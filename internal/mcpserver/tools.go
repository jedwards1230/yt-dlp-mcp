package mcpserver

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/jedwards1230/yt-dlp-mcp/internal/transcript"
	"github.com/jedwards1230/yt-dlp-mcp/internal/urlguard"
	"github.com/jedwards1230/yt-dlp-mcp/internal/ytdlp"
)

// ── search_videos, show_video_search ────────────────────────────────────────

type searchInput struct {
	Query string `json:"query" jsonschema:"what to search YouTube for"`
	Limit int    `json:"limit,omitempty" jsonschema:"number of results, 1-25; larger values are clamped to 25"`
}

type searchResult struct {
	ID              string `json:"id"`
	Title           string `json:"title"`
	URL             string `json:"url"`
	Channel         string `json:"channel,omitempty"`
	ChannelID       string `json:"channel_id,omitempty"`
	DurationSeconds *int64 `json:"duration_seconds,omitempty"`
	Duration        string `json:"duration,omitempty" jsonschema:"human-readable duration, m:ss or h:mm:ss"`
	ViewCount       *int64 `json:"view_count,omitempty"`
	LiveStatus      string `json:"live_status,omitempty"`
}

type searchOutput struct {
	Query   string         `json:"query"`
	Limit   int            `json:"limit" jsonschema:"the limit actually applied after clamping"`
	Count   int            `json:"count"`
	Results []searchResult `json:"results"`
}

func (s *server) search(ctx context.Context, _ *mcp.CallToolRequest, in searchInput) (*mcp.CallToolResult, searchOutput, error) {
	out, err := s.runSearch(ctx, "search_videos", in, defaultSearchLimit)
	return nil, out, err
}

func (s *server) showSearch(ctx context.Context, _ *mcp.CallToolRequest, in searchInput) (*mcp.CallToolResult, searchOutput, error) {
	out, err := s.runSearch(ctx, "show_video_search", in, defaultShowLimit)
	return nil, out, err
}

func (s *server) runSearch(ctx context.Context, tool string, in searchInput, defaultLimit int) (out searchOutput, err error) {
	start := time.Now()
	defer func() { s.logCall(tool, start, err, "limit", out.Limit) }()

	query := strings.TrimSpace(in.Query)
	if err := validateQuery(query); err != nil {
		return out, err
	}
	if !s.allow.Allows(urlguard.CanonicalYouTubeHost) {
		return out, fmt.Errorf("%s uses YouTube, but %s is not on this server's allowed host list", tool, urlguard.CanonicalYouTubeHost)
	}
	limit := clamp(in.Limit, defaultLimit, 1, maxSearchLimit)

	entries, err := s.backend.Search(ctx, query, limit)
	if err != nil {
		return out, err
	}
	out = searchOutput{Query: query, Limit: limit, Results: make([]searchResult, 0, len(entries))}
	for _, e := range entries {
		r := searchResult{
			ID: e.ID, Title: e.Title, URL: e.URL, Channel: e.Channel, ChannelID: e.ChannelID,
			ViewCount: intPtr(e.ViewCount), LiveStatus: e.LiveStatus,
		}
		if d := intPtr(e.Duration); d != nil {
			r.DurationSeconds = d
			r.Duration = transcript.FormatDuration(*d)
		}
		out.Results = append(out.Results, r)
	}
	out.Count = len(out.Results)
	return out, nil
}

func validateQuery(q string) error {
	if q == "" {
		return errors.New("query is required")
	}
	if n := utf8.RuneCountInString(q); n > maxQueryLength {
		return fmt.Errorf("query is %d characters; the limit is %d", n, maxQueryLength)
	}
	for _, r := range q {
		if unicode.IsControl(r) {
			return errors.New("query must not contain control characters or newlines")
		}
	}
	return nil
}

// ── get_info, show_video_info ───────────────────────────────────────────────

type getInfoInput struct {
	URL             string `json:"url" jsonschema:"video URL (http/https on the server's allowed hosts) or a bare 11-character YouTube video id"`
	FullDescription bool   `json:"full_description,omitempty" jsonschema:"return the whole description instead of the first 1500 characters"`
	IncludeTags     bool   `json:"include_tags,omitempty" jsonschema:"include the uploader's keyword tags"`
}

type chapterOut struct {
	Start        string `json:"start" jsonschema:"start time as mm:ss or hh:mm:ss"`
	StartSeconds int64  `json:"start_seconds"`
	EndSeconds   int64  `json:"end_seconds"`
	Title        string `json:"title"`
}

// chaptersOut bounds what the site sent: the number of chapters, reported by
// truncated, and the length of each title.
func chaptersOut(chapters []ytdlp.Chapter) (out []chapterOut, truncated bool) {
	if len(chapters) > maxChapters {
		chapters, truncated = chapters[:maxChapters], true
	}
	for _, c := range chapters {
		st := chapterSecond(c.StartTime)
		out = append(out, chapterOut{
			Start:        transcript.FormatTimestamp(time.Duration(st) * time.Second),
			StartSeconds: st,
			EndSeconds:   chapterSecond(c.EndTime),
			Title:        clipRunes(c.Title, maxChapterTitle),
		})
	}
	return out, truncated
}

// chapterSecond rounds a chapter's time to a second that also fits a
// time.Duration, whatever the site sent.
func chapterSecond(f float64) int64 {
	if math.IsNaN(f) {
		return 0
	}
	return int64(math.Round(min(max(f, 0), maxChapterSecond)))
}

// clipRunes cuts text to at most limit characters, the last one an ellipsis.
func clipRunes(text string, limit int) string {
	if utf8.RuneCountInString(text) <= limit {
		return text
	}
	return string([]rune(text)[:limit-1]) + "…"
}

type getInfoOutput struct {
	ID                   string       `json:"id"`
	Title                string       `json:"title"`
	URL                  string       `json:"url"`
	Channel              string       `json:"channel,omitempty"`
	ChannelID            string       `json:"channel_id,omitempty"`
	ChannelURL           string       `json:"channel_url,omitempty"`
	ChannelHandle        string       `json:"channel_handle,omitempty"`
	DurationSeconds      *int64       `json:"duration_seconds,omitempty"`
	Duration             string       `json:"duration,omitempty" jsonschema:"human-readable duration, m:ss or h:mm:ss"`
	UploadDate           string       `json:"upload_date,omitempty" jsonschema:"YYYY-MM-DD"`
	LiveStatus           string       `json:"live_status,omitempty"`
	Availability         string       `json:"availability,omitempty"`
	Language             string       `json:"language,omitempty" jsonschema:"spoken language reported by the site"`
	AgeLimit             *int64       `json:"age_limit,omitempty"`
	ViewCount            *int64       `json:"view_count,omitempty"`
	LikeCount            *int64       `json:"like_count,omitempty"`
	CommentCount         *int64       `json:"comment_count,omitempty"`
	Description          string       `json:"description"`
	DescriptionTruncated bool         `json:"description_truncated"`
	DescriptionLength    int          `json:"description_length" jsonschema:"length of the full description in characters"`
	Chapters             []chapterOut `json:"chapters,omitempty"`
	ChaptersTruncated    bool         `json:"chapters_truncated,omitempty" jsonschema:"the video has more chapters than listed here"`
	Categories           []string     `json:"categories,omitempty"`
	Tags                 []string     `json:"tags,omitempty"`
	HasSubtitles         bool         `json:"has_subtitles" jsonschema:"manual (uploaded) subtitles exist"`
	SubtitleLanguages    []string     `json:"subtitle_languages,omitempty" jsonschema:"manual subtitle language codes"`
	HasAutomaticCaptions bool         `json:"has_automatic_captions"`
	AutomaticOriginal    string       `json:"automatic_captions_original,omitempty" jsonschema:"code of the untranslated automatic track, e.g. en-orig"`
	AutomaticCount       int          `json:"automatic_captions_count" jsonschema:"number of automatic tracks, machine translations included"`
}

func (s *server) getInfo(ctx context.Context, _ *mcp.CallToolRequest, in getInfoInput) (*mcp.CallToolResult, getInfoOutput, error) {
	out, err := s.runInfo(ctx, "get_info", in)
	return nil, out, err
}

type showInfoInput struct {
	URL string `json:"url" jsonschema:"video URL (http/https on the server's allowed hosts) or a bare 11-character YouTube video id"`
}

// showInfo is getInfo for the inside app. The description is complete, because
// the user can read all of it there.
func (s *server) showInfo(ctx context.Context, _ *mcp.CallToolRequest, in showInfoInput) (*mcp.CallToolResult, getInfoOutput, error) {
	out, err := s.runInfo(ctx, "show_video_info", getInfoInput{URL: in.URL, FullDescription: true})
	return nil, out, err
}

func (s *server) runInfo(ctx context.Context, tool string, in getInfoInput) (out getInfoOutput, err error) {
	start := time.Now()
	var target urlguard.Target
	defer func() { s.logCall(tool, start, err, "target", target.URL) }()

	if target, err = s.allow.Resolve(in.URL); err != nil {
		return out, err
	}
	info, tracks, err := s.backend.Info(ctx, target.URL)
	if err != nil {
		return out, err
	}

	out = getInfoOutput{
		ID: info.ID, Title: info.Title, URL: firstNonEmpty(info.WebpageURL, target.URL),
		Channel: firstNonEmpty(info.Channel, info.Uploader), ChannelID: info.ChannelID, ChannelURL: info.ChannelURL,
		UploadDate:   isoDate(firstNonEmpty(info.UploadDate, info.ReleaseDate)),
		LiveStatus:   info.LiveStatus,
		Availability: info.Availability,
		Language:     info.Language,
		AgeLimit:     intPtr(info.AgeLimit),
		ViewCount:    intPtr(info.ViewCount),
		LikeCount:    intPtr(info.LikeCount),
		CommentCount: intPtr(info.CommentCount),
		Categories:   info.Categories,
	}
	if strings.HasPrefix(info.UploaderID, "@") {
		out.ChannelHandle = info.UploaderID
	}
	if d := intPtr(info.Duration); d != nil {
		out.DurationSeconds = d
		out.Duration = transcript.FormatDuration(*d)
	}
	out.DescriptionLength = utf8.RuneCountInString(info.Description)
	out.Description = info.Description
	if !in.FullDescription && out.DescriptionLength > descriptionLimit {
		out.Description = string([]rune(info.Description)[:descriptionLimit])
		out.DescriptionTruncated = true
	}
	out.Chapters, out.ChaptersTruncated = chaptersOut(info.Chapters)
	if in.IncludeTags {
		out.Tags = info.Tags
	}
	for _, t := range tracks.Manual {
		out.SubtitleLanguages = append(out.SubtitleLanguages, t.Code)
	}
	out.HasSubtitles = len(tracks.Manual) > 0
	out.HasAutomaticCaptions = len(tracks.Automatic) > 0
	out.AutomaticOriginal = tracks.OriginalAutomatic()
	out.AutomaticCount = len(tracks.Automatic)
	return out, nil
}

// ── list_subtitles ──────────────────────────────────────────────────────────

type listSubtitlesInput struct {
	URL                 string `json:"url" jsonschema:"video URL (http/https on the server's allowed hosts) or a bare 11-character YouTube video id"`
	IncludeTranslations bool   `json:"include_translations,omitempty" jsonschema:"also list every machine-translated automatic track (YouTube offers about 150)"`
}

type trackOut struct {
	Code     string `json:"code"`
	Name     string `json:"name,omitempty"`
	Original bool   `json:"original,omitempty" jsonschema:"the untranslated automatic track in the video's spoken language"`
}

type listSubtitlesOutput struct {
	VideoID          string     `json:"video_id"`
	Title            string     `json:"title"`
	URL              string     `json:"url"`
	Language         string     `json:"language,omitempty" jsonschema:"spoken language reported by the site"`
	Manual           []trackOut `json:"manual" jsonschema:"uploaded subtitles"`
	Automatic        []trackOut `json:"automatic" jsonschema:"automatic captions; by default only the original-language track"`
	AutomaticTotal   int        `json:"automatic_total" jsonschema:"number of automatic tracks including machine translations"`
	AutomaticOmitted int        `json:"automatic_omitted" jsonschema:"machine-translated automatic tracks left out; set include_translations to list them"`
	Unrequestable    []string   `json:"unrequestable,omitempty" jsonschema:"track codes the site reported that get_video_transcript cannot request (anything but letters, digits, - and _, or not starting with a letter); never set for YouTube"`
	Hint             string     `json:"hint,omitempty"`
}

func (s *server) listSubtitles(ctx context.Context, _ *mcp.CallToolRequest, in listSubtitlesInput) (_ *mcp.CallToolResult, out listSubtitlesOutput, err error) {
	start := time.Now()
	var target urlguard.Target
	defer func() { s.logCall("list_subtitles", start, err, "target", target.URL) }()

	if target, err = s.allow.Resolve(in.URL); err != nil {
		return nil, out, err
	}
	info, tracks, err := s.backend.Subtitles(ctx, target.URL)
	if err != nil {
		return nil, out, err
	}
	out = listSubtitlesOutput{
		VideoID: info.ID, Title: info.Title, URL: firstNonEmpty(info.WebpageURL, target.URL), Language: info.Language,
		Manual: make([]trackOut, 0, len(tracks.Manual)), Automatic: []trackOut{},
		AutomaticTotal: len(tracks.Automatic),
	}
	// Every code listed here must work as get_video_transcript's lang, so a code
	// it would reject is reported apart instead (YouTube never produces one).
	requestable := func(code string) bool {
		if ytdlp.ValidateLang(code) != nil {
			out.Unrequestable = append(out.Unrequestable, code)
			return false
		}
		return true
	}
	for _, t := range tracks.Manual {
		if requestable(t.Code) {
			out.Manual = append(out.Manual, trackOut{Code: t.Code, Name: t.Name})
		}
	}
	orig := tracks.OriginalAutomatic()
	if ytdlp.ValidateLang(orig) != nil {
		orig = ""
	}
	// Without an "-orig" marker (non-YouTube sites) there is no way to tell
	// originals from translations, so everything is listed.
	listAll := in.IncludeTranslations || orig == ""
	omitted := 0
	for _, t := range tracks.Automatic {
		if !requestable(t.Code) {
			continue
		}
		isOrig := t.Code == orig
		if listAll || isOrig {
			out.Automatic = append(out.Automatic, trackOut{Code: t.Code, Name: t.Name, Original: isOrig})
		} else {
			omitted++
		}
	}
	out.AutomaticOmitted = omitted
	out.Hint = subtitleHint(out.Manual, info.Language, orig)
	return nil, out, nil
}

// subtitleHint suggests get_video_transcript arguments: the manual track in the
// video's spoken language (else English, else the first one listed) and the
// original automatic track.
func subtitleHint(manual []trackOut, spoken, orig string) string {
	var parts []string
	if code := preferredManual(manual, spoken); code != "" {
		parts = append(parts, fmt.Sprintf("get_video_transcript lang=%q returns the manual track", code))
	}
	if orig != "" {
		parts = append(parts, fmt.Sprintf("lang=%q source=\"auto\" returns the original automatic captions", orig))
	}
	if len(parts) == 0 {
		return ""
	}
	return strings.Join(parts, "; ")
}

func preferredManual(manual []trackOut, spoken string) string {
	if len(manual) == 0 {
		return ""
	}
	for _, want := range []string{spoken, defaultLang} {
		if want == "" {
			continue
		}
		for _, m := range manual {
			if m.Code == want {
				return m.Code
			}
		}
		for _, m := range manual {
			if strings.HasPrefix(m.Code, want+"-") {
				return m.Code
			}
		}
	}
	return manual[0].Code
}

// ── get_video_transcript ────────────────────────────────────────────────────

type getTranscriptInput struct {
	URL        string `json:"url" jsonschema:"video URL (http/https on the server's allowed hosts) or a bare 11-character YouTube video id"`
	Lang       string `json:"lang,omitempty" jsonschema:"subtitle language code from list_subtitles, e.g. en, pt-BR, en-orig, en-eEY6OEpapPo"`
	Source     string `json:"source,omitempty" jsonschema:"any (manual track if present, else automatic captions), manual, or auto"`
	Timestamps bool   `json:"timestamps,omitempty" jsonschema:"prefix each line with its start time as [mm:ss] or [hh:mm:ss]"`
	Offset     int    `json:"offset,omitempty" jsonschema:"index of the first segment to return; pass next_offset from the previous page"`
	Limit      int    `json:"limit,omitempty" jsonschema:"maximum segments (caption lines) per page, 1-2000; larger values are clamped"`
}

type getTranscriptOutput struct {
	VideoID        string `json:"video_id"`
	Title          string `json:"title"`
	URL            string `json:"url"`
	Lang           string `json:"lang" jsonschema:"code of the track actually used: the requested lang, or {lang}-{track id} when a named manual track in that language was chosen"`
	Source         string `json:"source" jsonschema:"manual or auto, the kind of track actually used"`
	AutoTranslated bool   `json:"auto_translated,omitempty" jsonschema:"the automatic track is a machine translation, not the spoken language"`
	Format         string `json:"format" jsonschema:"subtitle format converted: json3, vtt or srt"`
	Offset         int    `json:"offset"`
	Returned       int    `json:"returned" jsonschema:"segments on this page"`
	TotalSegments  int    `json:"total_segments"`
	NextOffset     int    `json:"next_offset" jsonschema:"offset for the next page; equals total_segments when done"`
	HasMore        bool   `json:"has_more"`
	Text           string `json:"text" jsonschema:"one caption line per line"`
}

// cachedTranscript is a fetched, cleaned transcript plus its metadata.
type cachedTranscript struct {
	videoID, title, url, lang string
	automatic, translated     bool
	format                    transcript.Format
	segments                  []transcript.Segment
	chapters                  []chapterOut
	chaptersTruncated         bool
	channel                   string
	duration                  *float64
	otherTracks               bool // set with an error: the video has captions, but not the ones asked for
}

// source names the kind of track the way the tools report it.
func (t *cachedTranscript) source() string {
	if t.automatic {
		return "auto"
	}
	return "manual"
}

// transcriptKey is the cache key of the track that lang and src ask for.
func transcriptKey(target urlguard.Target, lang string, src ytdlp.Source) string {
	return target.URL + "\x00" + lang + "\x00" + string(src)
}

func (s *server) getTranscript(ctx context.Context, _ *mcp.CallToolRequest, in getTranscriptInput) (*mcp.CallToolResult, getTranscriptOutput, error) {
	out, _, err := s.runTranscript(ctx, "get_video_transcript", in)
	return nil, out, err
}

type showTranscriptInput struct {
	URL    string `json:"url" jsonschema:"video URL (http/https on the server's allowed hosts) or a bare 11-character YouTube video id"`
	Lang   string `json:"lang,omitempty" jsonschema:"subtitle language code from list_subtitles, e.g. en, pt-BR, en-orig, en-eEY6OEpapPo"`
	Source string `json:"source,omitempty" jsonschema:"any (manual track if present, else automatic captions), manual, or auto"`
}

type showTranscriptOutput struct {
	getTranscriptOutput
	Chapters          []chapterOut `json:"chapters,omitempty"`
	ChaptersTruncated bool         `json:"chapters_truncated,omitempty"`
}

// showTranscript is the first timed page of getTranscript for the reader app,
// which reads the rest itself through get_video_transcript.
func (s *server) showTranscript(ctx context.Context, _ *mcp.CallToolRequest, in showTranscriptInput) (*mcp.CallToolResult, showTranscriptOutput, error) {
	page, t, err := s.runTranscript(ctx, "show_video_transcript", getTranscriptInput{
		URL: in.URL, Lang: in.Lang, Source: in.Source, Timestamps: true, Limit: showTranscriptPage,
	})
	if err != nil {
		return nil, showTranscriptOutput{}, err
	}
	if page.HasMore {
		// The app asks for the rest by the track it was shown, which need not be how this call named it.
		if target, err := s.allow.Resolve(page.URL); err == nil {
			s.cache.put(transcriptKey(target, page.Lang, ytdlp.Source(page.Source)), t)
		}
	}
	return nil, showTranscriptOutput{getTranscriptOutput: page, Chapters: t.chapters, ChaptersTruncated: t.chaptersTruncated}, nil
}

// runTranscript returns one page of a transcript and the whole of it, which is
// shared with the cache and must not be changed.
func (s *server) runTranscript(ctx context.Context, tool string, in getTranscriptInput) (out getTranscriptOutput, t *cachedTranscript, err error) {
	start := time.Now()
	var target urlguard.Target
	cached := false
	defer func() {
		s.logCall(tool, start, err, "target", target.URL, "cached", cached, "offset", in.Offset)
	}()

	if target, err = s.allow.Resolve(in.URL); err != nil {
		return out, nil, err
	}
	lang := strings.TrimSpace(in.Lang)
	if lang == "" {
		lang = defaultLang
	}
	if err := ytdlp.ValidateLang(lang); err != nil {
		return out, nil, err
	}
	var src ytdlp.Source
	switch strings.ToLower(strings.TrimSpace(in.Source)) {
	case "", "any":
		src = ytdlp.SourceAny
	case "manual":
		src = ytdlp.SourceManual
	case "auto":
		src = ytdlp.SourceAutomatic
	default:
		return out, nil, fmt.Errorf("source %q is not one of any, manual, auto", in.Source)
	}
	if in.Offset < 0 {
		return out, nil, fmt.Errorf("offset %d is negative; start at 0", in.Offset)
	}
	limit := clamp(in.Limit, defaultTranscriptPage, 1, maxTranscriptPage)

	key := transcriptKey(target, lang, src)
	if t, cached = s.cache.get(key); !cached {
		if t, err = s.fetchTranscript(ctx, target, lang, src); err != nil {
			return out, nil, err
		}
		s.cache.put(key, t)
	}

	page, err := transcript.Paginate(t.segments, in.Offset, limit, maxPageBytes, in.Timestamps)
	if err != nil {
		return out, nil, err
	}
	return getTranscriptOutput{
		VideoID: t.videoID, Title: t.title, URL: t.url, Lang: t.lang, Source: t.source(),
		AutoTranslated: t.translated, Format: string(t.format),
		Offset: page.Offset, Returned: page.Returned, TotalSegments: page.Total,
		NextOffset: page.NextOffset, HasMore: page.HasMore, Text: page.Text,
	}, t, nil
}

var errEmptyTrack = errors.New("contains no text")

// fetchTranscript runs yt-dlp. With an error, the transcript is not nil when
// yt-dlp got as far as naming the video, and holds no more than that.
func (s *server) fetchTranscript(ctx context.Context, target urlguard.Target, lang string, src ytdlp.Source) (*cachedTranscript, error) {
	f, err := s.backend.Transcript(ctx, target.URL, lang, src)
	t := &cachedTranscript{
		videoID: f.Info.ID, title: f.Info.Title, url: firstNonEmpty(f.Info.WebpageURL, target.URL),
		channel: firstNonEmpty(f.Info.Channel, f.Info.Uploader), duration: f.Info.Duration,
	}
	if err != nil {
		// For a video it can't load, yt-dlp makes up a title.
		if e := (*ytdlp.Error)(nil); t.title == "" || errors.As(err, &e) && e.Kind == ytdlp.KindUnavailable {
			return nil, err
		}
		t.otherTracks = len(f.Tracks.Manual)+len(f.Tracks.Automatic) > 0
		return t, err
	}
	segs, err := transcript.Parse(f.Data, f.Format)
	if err != nil {
		return t, fmt.Errorf("converting the %s %s track: %w", lang, f.Format, err)
	}
	segs = transcript.Clean(segs, f.Automatic)
	if len(segs) == 0 {
		return t, fmt.Errorf("the %s subtitle track exists but %w", lang, errEmptyTrack)
	}
	t.lang, t.automatic, t.format, t.segments = f.Lang, f.Automatic, f.Format, segs
	t.chapters, t.chaptersTruncated = chaptersOut(f.Info.Chapters)
	if orig := f.Tracks.OriginalAutomatic(); f.Automatic && orig != "" {
		spoken := strings.TrimSuffix(orig, "-orig")
		t.translated = lang != orig && lang != spoken
	}
	return t, nil
}

// ── helpers ─────────────────────────────────────────────────────────────────

// clamp returns def for 0 and otherwise bounds v to [lo, hi].
func clamp(v, def, lo, hi int) int {
	if v == 0 {
		v = def
	}
	return min(max(v, lo), hi)
}

func intPtr(f *float64) *int64 {
	if f == nil || math.IsNaN(*f) || math.IsInf(*f, 0) {
		return nil
	}
	v := int64(math.Round(*f))
	return &v
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if v != "" {
			return v
		}
	}
	return ""
}

// isoDate turns yt-dlp's YYYYMMDD into YYYY-MM-DD; anything else passes through.
func isoDate(d string) string {
	if len(d) == 8 && strings.Trim(d, "0123456789") == "" {
		return d[:4] + "-" + d[4:6] + "-" + d[6:]
	}
	return d
}
