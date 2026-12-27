package mcpserver

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/jsonschema-go/jsonschema"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/jedwards1230/yt-dlp-mcp/internal/transcript"
	"github.com/jedwards1230/yt-dlp-mcp/internal/urlguard"
	"github.com/jedwards1230/yt-dlp-mcp/internal/ytdlp"
)

// ── show_video_moments ──────────────────────────────────────────────────────

// Limits on one show_video_moments call. Each video is a yt-dlp run of its own
// unless its transcript is cached, and a client may give up on a call after
// about 27 s, so the call answers with what it has when its time is up.
const (
	maxMomentVideos = 6
	maxPhraseLength = 100
	maxRelated      = 4
	maxMoments      = 8 // per video
	momentRuns      = 3 // yt-dlp runs at once for all calls together; leaves one of the default four slots free
	momentsBudget   = 24 * time.Second
)

type momentsInput struct {
	Videos  []string `json:"videos" jsonschema:"1-6 videos to search, each a video URL (http/https on the server's allowed hosts) or a bare 11-character YouTube video id"`
	Phrase  string   `json:"phrase" jsonschema:"words to find, said in this order; case is ignored and a longer ending also counts (limit screw finds limit screws)"`
	Related []string `json:"related,omitempty" jsonschema:"up to 4 other phrases the user may want next, offered as buttons and not searched yet"`
	Lang    string   `json:"lang,omitempty" jsonschema:"subtitle language code to search in, the language the phrase is in"`
}

type momentsOutput struct {
	Summary  string        `json:"summary" jsonschema:"what was found, and which videos could not be searched and why"`
	Phrase   string        `json:"phrase"`
	Related  []string      `json:"related,omitempty"`
	Lang     string        `json:"lang"`
	Complete bool          `json:"complete" jsonschema:"false when a video failed or was not reached in time, so the phrase may be said there too"`
	Videos   []momentVideo `json:"videos" jsonschema:"every video asked for, in that order"`
}

// Outcomes of searching one video.
const (
	momentSearched    = "searched"
	momentNoCaptions  = "no_captions"
	momentOtherLang   = "other_language"
	momentFailed      = "failed"
	momentNotFinished = "not_finished"
)

type momentVideo struct {
	VideoID         string      `json:"video_id,omitempty"`
	Title           string      `json:"title,omitempty" jsonschema:"missing when the video could not be read"`
	URL             string      `json:"url"`
	Channel         string      `json:"channel,omitempty"`
	DurationSeconds *int64      `json:"duration_seconds,omitempty"`
	Duration        string      `json:"duration,omitempty"`
	Status          string      `json:"status" jsonschema:"searched, no_captions (nothing to search), other_language (has captions, but none in lang; see reason), failed (see reason), or not_finished (time ran out; call again to go on)"`
	Reason          string      `json:"reason,omitempty"`
	Lang            string      `json:"lang,omitempty" jsonschema:"code of the track searched"`
	Source          string      `json:"source,omitempty" jsonschema:"manual or auto, the kind of track searched"`
	AutoTranslated  bool        `json:"auto_translated,omitempty" jsonschema:"the track is a machine translation, not the spoken language"`
	Mentions        int         `json:"mentions" jsonschema:"how often the phrase is said"`
	Moments         []momentOut `json:"moments,omitempty" jsonschema:"where it is said, in order; mentions close together share one"`
	MoreMoments     bool        `json:"more_moments,omitempty" jsonschema:"it is said again after the last moment listed"`
}

type momentOut struct {
	Start        string `json:"start"`
	StartSeconds int64  `json:"start_seconds"`
	Text         string `json:"text" jsonschema:"the words around it, from the captions"`
}

// momentsSchema states the limits that struct tags cannot express.
func momentsSchema() *jsonschema.Schema {
	schema := inputSchema[momentsInput](map[string]any{"lang": defaultLang}, nil)
	videos, related, phrase := mustProp(schema, "videos"), mustProp(schema, "related"), mustProp(schema, "phrase")
	videos.MinItems, videos.MaxItems = jsonschema.Ptr(1), jsonschema.Ptr(maxMomentVideos)
	related.MaxItems = jsonschema.Ptr(maxRelated)
	phrase.MinLength, phrase.MaxLength = jsonschema.Ptr(2), jsonschema.Ptr(maxPhraseLength)
	return schema
}

func (s *server) showMoments(ctx context.Context, _ *mcp.CallToolRequest, in momentsInput) (_ *mcp.CallToolResult, out momentsOutput, err error) {
	start := time.Now()
	defer func() {
		s.logCall("show_video_moments", start, err, "videos", len(in.Videos), "complete", out.Complete)
	}()

	phrase, find, err := parsePhrase(in.Phrase)
	if err != nil {
		return nil, out, err
	}
	if len(in.Related) > maxRelated {
		return nil, out, fmt.Errorf("related has %d phrases; the limit is %d", len(in.Related), maxRelated)
	}
	var related []string
	for _, r := range in.Related {
		words, _, err := parsePhrase(r)
		if err != nil {
			return nil, out, fmt.Errorf("related: %w", err)
		}
		related = append(related, words)
	}
	lang := firstNonEmpty(strings.TrimSpace(in.Lang), defaultLang)
	if err := ytdlp.ValidateLang(lang); err != nil {
		return nil, out, err
	}
	// Every address is checked before the first yt-dlp run.
	var targets []urlguard.Target
	for _, v := range in.Videos {
		target, err := s.allow.Resolve(v)
		if err != nil {
			return nil, out, err
		}
		if !slices.ContainsFunc(targets, func(t urlguard.Target) bool { return t.URL == target.URL }) {
			targets = append(targets, target)
		}
	}
	if n := len(targets); n == 0 || n > maxMomentVideos {
		return nil, out, fmt.Errorf("videos names %d videos; pass 1-%d, and make a second call for more", n, maxMomentVideos)
	}

	videos := s.searchVideos(ctx, targets, lang, find)
	if err := ctx.Err(); err != nil {
		return nil, out, fmt.Errorf("the request was canceled before every video was searched: %w", err)
	}
	complete := !slices.ContainsFunc(videos, func(v momentVideo) bool { return v.Status == momentFailed || v.Status == momentNotFinished })
	return nil, momentsOutput{
		Summary: momentsSummary(phrase, videos), Phrase: phrase, Related: related, Lang: lang, Complete: complete, Videos: videos,
	}, nil
}

// searchVideos searches all targets at once, as far as momentRuns allows, and
// returns after s.momentsBudget at the latest. A video not done by then is
// marked not_finished; its run is killed.
func (s *server) searchVideos(ctx context.Context, targets []urlguard.Target, lang string, find *regexp.Regexp) []momentVideo {
	ctx, cancel := context.WithTimeout(ctx, s.momentsBudget)
	defer cancel()

	type result struct {
		index int
		video momentVideo
	}
	// Buffered, so a run that ends after the budget is not stuck on sending.
	results := make(chan result, len(targets))
	videos := make([]momentVideo, len(targets))
	for i, target := range targets {
		videos[i] = momentVideo{
			VideoID: target.VideoID, URL: target.URL, Status: momentNotFinished,
			Reason: "time ran out before this video was searched; call again to go on",
		}
		go func() {
			if v, ok := s.searchVideo(ctx, target, lang, find); ok {
				results <- result{i, v}
			}
		}()
	}
	for range targets {
		select {
		case r := <-results:
			videos[r.index] = r.video
		case <-ctx.Done():
			// Both cases may have been ready: keep what is done.
			for len(results) > 0 {
				r := <-results
				videos[r.index] = r.video
			}
			return videos
		}
	}
	return videos
}

// searchVideo reports ok=false when ctx ended first.
func (s *server) searchVideo(ctx context.Context, target urlguard.Target, lang string, find *regexp.Regexp) (_ momentVideo, ok bool) {
	t, err := s.momentTranscript(ctx, target, lang)
	if err != nil && ctx.Err() != nil {
		return momentVideo{}, false
	}
	v := momentVideo{VideoID: target.VideoID, URL: target.URL, Status: momentFailed}
	if t != nil {
		v.VideoID, v.Title, v.Channel = firstNonEmpty(t.videoID, target.VideoID), t.title, t.channel
		if v.DurationSeconds = intPtr(t.duration); v.DurationSeconds != nil {
			v.Duration = transcript.FormatDuration(*v.DurationSeconds)
		}
	}
	if err != nil {
		v.Reason = err.Error()
		var e *ytdlp.Error
		// With a cause, yt-dlp only failed to see any captions.
		none := errors.As(err, &e) && e.Kind == ytdlp.KindNoSubtitles && e.Err == nil
		switch {
		case none && t != nil && t.otherTracks:
			v.Status = momentOtherLang
		case none || errors.Is(err, errEmptyTrack):
			v.Status = momentNoCaptions
		}
		return v, true
	}
	v.Status, v.Lang, v.Source, v.AutoTranslated = momentSearched, t.lang, t.source(), t.translated
	v.Mentions, v.Moments = findMoments(t.segments, find)
	if len(v.Moments) > maxMoments {
		v.Moments, v.MoreMoments = v.Moments[:maxMoments], true
	}
	return v, true
}

// momentTranscript reads a transcript from the cache, or with yt-dlp once one
// of the momentRuns slots is free. With an error, the transcript may still name
// the video.
func (s *server) momentTranscript(ctx context.Context, target urlguard.Target, lang string) (*cachedTranscript, error) {
	key := transcriptKey(target, lang, ytdlp.SourceAny)
	if t, ok := s.cache.get(key); ok {
		return t, nil
	}
	select {
	case s.momentSlots <- struct{}{}:
		defer func() { <-s.momentSlots }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	// Another call may have read it while this one waited.
	if t, ok := s.cache.get(key); ok {
		return t, nil
	}
	t, err := s.fetchTranscript(ctx, target, lang, ytdlp.SourceAny)
	if err == nil {
		s.cache.put(key, t)
	}
	return t, err
}

// parsePhrase tidies a phrase and returns what finds it. Its words may be
// apart by any whitespace, since captions break lines anywhere.
func parsePhrase(raw string) (string, *regexp.Regexp, error) {
	words := strings.Fields(raw)
	phrase := strings.Join(words, " ")
	if n := utf8.RuneCountInString(phrase); n < 2 || n > maxPhraseLength {
		return "", nil, fmt.Errorf("phrase %q is %d characters; pass 2-%d", phrase, n, maxPhraseLength)
	}
	for i, w := range words {
		w = strings.NewReplacer("'", "’").Replace(w)
		words[i] = strings.ReplaceAll(regexp.QuoteMeta(w), "’", "['’]")
	}
	find, err := regexp.Compile(`(?i)` + strings.Join(words, `\s+`))
	if err != nil {
		return "", nil, fmt.Errorf("phrase %q can't be searched for: %w", phrase, err)
	}
	return phrase, find, nil
}

// findMoments returns how often a phrase is said, and the words around each
// place. A mention already inside the last quote does not get its own.
func findMoments(segs []transcript.Segment, find *regexp.Regexp) (mentions int, moments []momentOut) {
	var b strings.Builder
	starts := make([]int, len(segs)) // where each segment begins in the text
	for i, seg := range segs {
		if i > 0 {
			b.WriteByte(' ')
		}
		starts[i] = b.Len()
		b.WriteString(seg.Text)
	}
	text := b.String()
	quoted := 0 // end of the last quote
	for next := 0; ; {
		m := find.FindStringIndex(text[next:])
		if m == nil {
			return mentions, moments
		}
		m[0], m[1] = m[0]+next, m[1]+next
		if insideWord(text, m[0]) {
			// A mention can start inside this one: "so so" in "also so so".
			_, size := utf8.DecodeRuneInString(text[m[0]:])
			next = m[0] + size
			continue
		}
		next = m[1]
		mentions++
		if m[1] <= quoted {
			continue
		}
		seg, exact := slices.BinarySearch(starts, m[0])
		if !exact {
			seg--
		}
		var quote string
		quote, quoted = quoteAround(text, m[0], m[1])
		at := segs[seg].Start.Truncate(time.Second)
		moments = append(moments, momentOut{Start: transcript.FormatTimestamp(at), StartSeconds: int64(at / time.Second), Text: quote})
	}
}

// insideWord reports whether a match at i starts in the middle of a word, as
// "hanger" does in "changer". Only alphabets that put spaces between words can
// tell; the last of them in Unicode order is Armenian.
func insideWord(text string, i int) bool {
	first, _ := utf8.DecodeRuneInString(text[i:])
	before, _ := utf8.DecodeLastRuneInString(text[:i])
	letter := func(r rune) bool { return r < 0x590 && (unicode.IsLetter(r) || unicode.IsDigit(r)) }
	return letter(first) && letter(before)
}

// How much of the text around a match to quote, in bytes.
const (
	quoteBefore = 80
	quoteAfter  = 130
	quoteShort  = 90 // a sentence shorter than this takes the next one along
)

var sentenceEnd = regexp.MustCompile(`[.?!…]["'”’)]?(?:\s|$)`)

// quoteAround returns the sentence that text[from:to] is said in, or as much of
// it as fits, and where the quote ends. Automatic captions have no full stops,
// so there it is a run of words, with "…" where it was cut.
func quoteAround(text string, from, to int) (quote string, end int) {
	begin, cutBefore := max(0, from-quoteBefore), from > quoteBefore
	for ; !utf8.RuneStart(text[begin]); begin++ {
	}
	if ends := sentenceEnd.FindAllStringIndex(text[begin:from], -1); len(ends) > 0 {
		begin, cutBefore = begin+ends[len(ends)-1][1], false
	} else if cutBefore {
		if i := strings.IndexByte(text[begin:from], ' '); i >= 0 {
			begin += i + 1
		}
	}

	end, cutAfter := min(len(text), to+quoteAfter), to+quoteAfter < len(text)
	for end < len(text) && !utf8.RuneStart(text[end]) {
		end--
	}
	// A match can end with the full stop itself, so look from its last character.
	_, size := utf8.DecodeLastRuneInString(text[:to])
	switch ends := sentenceEnd.FindAllStringIndex(text[to-size:end], 2); {
	case len(ends) == 2 && to-size+ends[0][1]-begin < quoteShort:
		end, cutAfter = to-size+ends[1][1], false
	case len(ends) > 0:
		end, cutAfter = to-size+ends[0][1], false
	case cutAfter:
		if i := strings.LastIndexByte(text[to:end], ' '); i >= 0 {
			end = to + i
		}
	}
	quote = strings.TrimSpace(text[begin:end])
	if cutBefore {
		quote = "…" + quote
	}
	if cutAfter {
		quote += "…"
	}
	return quote, end
}

// momentsSummary says in words what the result holds, so that no missing video
// goes unnoticed.
func momentsSummary(phrase string, videos []momentVideo) string {
	name := func(v momentVideo) string {
		if v.Title == "" {
			return firstNonEmpty(v.VideoID, v.URL)
		}
		return fmt.Sprintf("%q (%s)", v.Title, firstNonEmpty(v.VideoID, v.URL))
	}
	var said, searched int
	var silent, noCaptions, otherLang, failed, unfinished []string
	for _, v := range videos {
		switch v.Status {
		case momentSearched:
			searched++
			if v.Mentions > 0 {
				said++
			} else {
				silent = append(silent, name(v))
			}
		case momentNoCaptions:
			noCaptions = append(noCaptions, name(v))
		case momentOtherLang:
			otherLang = append(otherLang, name(v)+": "+v.Reason)
		case momentFailed:
			failed = append(failed, name(v)+": "+v.Reason)
		default:
			unfinished = append(unfinished, name(v))
		}
	}
	parts := []string{fmt.Sprintf("Searched %d of %d videos for %q; it is said in %d.", searched, len(videos), phrase, said)}
	for _, p := range []struct {
		label string
		names []string
	}{
		{"Not said in: ", silent},
		{"No captions to search: ", noCaptions},
		{"No captions in this language: ", otherLang},
		{"NOT SEARCHED, failed: ", failed},
		{"NOT SEARCHED, time ran out (call again to go on): ", unfinished},
	} {
		if len(p.names) > 0 {
			parts = append(parts, p.label+strings.Join(p.names, "; ")+".")
		}
	}
	return strings.Join(parts, " ")
}
