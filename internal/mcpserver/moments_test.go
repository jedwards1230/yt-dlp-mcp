package mcpserver

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/jedwards1230/yt-dlp-mcp/internal/transcript"
	"github.com/jedwards1230/yt-dlp-mcp/internal/urlguard"
	"github.com/jedwards1230/yt-dlp-mcp/internal/ytdlp"
)

// sayingBackend answers Transcript per video id and records the runs.
type sayingBackend struct {
	stubBackend
	takes map[string]time.Duration // how long a video's run takes
	fails map[string]error
	other map[string]bool   // has captions in another language only
	says  map[string]string // default "limit screw here."

	mu            sync.Mutex
	runs          []string
	running, most int
}

func (b *sayingBackend) Transcript(ctx context.Context, target, _ string, _ ytdlp.Source) (ytdlp.SubtitleFile, error) {
	_, id, _ := strings.Cut(target, "v=")
	b.mu.Lock()
	b.runs = append(b.runs, id)
	b.running++
	b.most = max(b.most, b.running)
	b.mu.Unlock()
	defer func() {
		b.mu.Lock()
		b.running--
		b.mu.Unlock()
	}()
	select {
	case <-time.After(b.takes[id]):
	case <-ctx.Done():
		return ytdlp.SubtitleFile{}, &ytdlp.Error{Kind: ytdlp.KindCanceled, Msg: "canceled", Err: ctx.Err()}
	}
	seconds := 331.0
	f := ytdlp.SubtitleFile{Info: ytdlp.VideoInfo{ID: id, Title: "About " + id, Channel: "Kettle Lane", Duration: &seconds}}
	if b.other[id] {
		f.Tracks.Manual = []ytdlp.Track{{Code: "de"}}
	}
	if err := b.fails[id]; err != nil {
		return f, err
	}
	words, ok := b.says[id]
	if !ok {
		words = "limit screw here."
	}
	f.Lang, f.Format, f.Data = "en", transcript.FormatVTT, []byte("WEBVTT\n\n00:00:41.000 --> 00:00:43.000\n"+words+"\n")
	return f, nil
}

func momentsServer(t *testing.T, b *sayingBackend) *server {
	t.Helper()
	allow, err := urlguard.NewAllowlist(urlguard.DefaultHosts)
	if err != nil {
		t.Fatal(err)
	}
	return &server{
		backend: b, allow: allow, log: discardLogger(),
		cache:       newTranscriptCache(time.Hour, cacheEntries, cacheBytes, time.Now),
		momentSlots: make(chan struct{}, momentRuns), momentsBudget: momentsBudget,
	}
}

func videoIDs(n int) []string {
	ids := make([]string, n)
	for i := range ids {
		ids[i] = fmt.Sprintf("sampleBk%03d", i+1)
	}
	return ids
}

func statuses(out momentsOutput) []string {
	var got []string
	for _, v := range out.Videos {
		got = append(got, v.Status)
	}
	return got
}

// TestMomentsStayInsideBudget checks the promise a client relies on: the call
// ends in time, keeps what is done, and names every video it did not get to. A
// second call goes on from there.
func TestMomentsStayInsideBudget(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ids := videoIDs(6)
		b := &sayingBackend{takes: map[string]time.Duration{}}
		for _, id := range ids {
			b.takes[id] = 13 * time.Second // time for one round of momentRuns, not two
		}
		s := momentsServer(t, b)
		start := time.Now()
		_, out, err := s.showMoments(t.Context(), nil, momentsInput{Videos: ids, Phrase: "limit screw"})
		if err != nil {
			t.Fatal(err)
		}
		if took := time.Since(start); took != momentsBudget {
			t.Errorf("took %s, want %s", took, momentsBudget)
		}
		var missing []string
		_, named, _ := strings.Cut(out.Summary, "NOT SEARCHED, time ran out")
		for i, v := range out.Videos {
			if v.VideoID != ids[i] {
				t.Errorf("video %d is %s, want %s", i, v.VideoID, ids[i])
			}
			if v.Status == momentNotFinished {
				missing = append(missing, ids[i])
			} else if v.Status != momentSearched || v.Mentions != 1 {
				t.Errorf("video %d = %+v", i, v)
			}
			if strings.Contains(named, ids[i]) != (v.Status == momentNotFinished) {
				t.Errorf("summary and status of %s (%s) disagree: %s", ids[i], v.Status, out.Summary)
			}
		}
		if len(missing) != len(ids)-momentRuns {
			t.Errorf("missing = %v, want %d videos", missing, len(ids)-momentRuns)
		}
		if out.Complete {
			t.Error("complete = true with videos missing")
		}

		synctest.Wait()
		if b.running != 0 {
			t.Errorf("%d runs still going after the call", b.running)
		}
		b.runs = nil
		_, out, err = s.showMoments(t.Context(), nil, momentsInput{Videos: ids, Phrase: "here"})
		if err != nil || !out.Complete {
			t.Errorf("second call: complete = %v, err = %v", out.Complete, err)
		}
		slices.Sort(b.runs)
		if !slices.Equal(b.runs, missing) {
			t.Errorf("second call ran yt-dlp for %v, want only the missing videos", b.runs)
		}
	})
}

// TestMomentsLimitRuns checks that calls made at the same time share one limit.
func TestMomentsLimitRuns(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ids := videoIDs(12)
		b := &sayingBackend{takes: map[string]time.Duration{}}
		for _, id := range ids {
			b.takes[id] = time.Second
		}
		s := momentsServer(t, b)
		var wg sync.WaitGroup
		for _, part := range [][]string{ids[:6], ids[6:]} {
			wg.Go(func() {
				if _, out, err := s.showMoments(t.Context(), nil, momentsInput{Videos: part, Phrase: "limit"}); err != nil || !out.Complete {
					t.Errorf("complete = %v, err = %v", out.Complete, err)
				}
			})
		}
		wg.Wait()
		if b.most != momentRuns || len(b.runs) != 12 {
			t.Errorf("%d runs, at most %d at once; want 12 and %d", len(b.runs), b.most, momentRuns)
		}
	})
}

func TestMomentsCanceled(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := &sayingBackend{takes: map[string]time.Duration{"sampleBk001": time.Minute}}
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		_, _, err := momentsServer(t, b).showMoments(ctx, nil, momentsInput{Videos: videoIDs(2), Phrase: "limit"})
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Errorf("err = %v", err)
		}
	})
}

// TestMomentsReportEveryVideo checks that a video that can't be searched is
// named with its reason, next to what the others say.
func TestMomentsReportEveryVideo(t *testing.T) {
	ids := videoIDs(6)
	b := &sayingBackend{
		fails: map[string]error{
			ids[1]: &ytdlp.Error{Kind: ytdlp.KindNoSubtitles, Msg: `no subtitles in language "en"`},
			ids[2]: &ytdlp.Error{Kind: ytdlp.KindFailed, Msg: "yt-dlp failed: broken"},
			ids[4]: &ytdlp.Error{Kind: ytdlp.KindNoSubtitles, Msg: "only de"},
			ids[5]: &ytdlp.Error{Kind: ytdlp.KindNoSubtitles, Msg: "none seen", Err: errors.New("bot check")},
		},
		other: map[string]bool{ids[4]: true},
		says:  map[string]string{ids[3]: "nothing of the kind"},
	}
	in := momentsInput{Videos: append(ids, "https://youtu.be/"+ids[0]), Phrase: " limit\n screw", Related: []string{"cable  tension"}}
	_, out, err := momentsServer(t, b).showMoments(t.Context(), nil, in)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := statuses(out), []string{momentSearched, momentNoCaptions, momentFailed, momentSearched, momentOtherLang, momentFailed}; !slices.Equal(got, want) {
		t.Errorf("statuses = %v, want %v (the repeated video once)", got, want)
	}
	first := out.Videos[0]
	if first.Mentions != 1 || len(first.Moments) != 1 || first.Moments[0] != (momentOut{Start: "00:41", StartSeconds: 41, Text: "limit screw here."}) {
		t.Errorf("first video = %+v", first)
	}
	if first.Title != "About sampleBk001" || first.Channel != "Kettle Lane" || first.Duration != "5:31" || first.Source != "manual" {
		t.Errorf("first video = %+v", first)
	}
	if out.Videos[1].Title != "About sampleBk002" {
		t.Errorf("a video without captions lost its title: %+v", out.Videos[1])
	}
	if out.Complete || out.Phrase != "limit screw" || !slices.Equal(out.Related, []string{"cable tension"}) {
		t.Errorf("out = %+v", out)
	}
	want := `Searched 2 of 6 videos for "limit screw"; it is said in 1. Not said in: "About sampleBk004" (sampleBk004). ` +
		`No captions to search: "About sampleBk002" (sampleBk002). No captions in this language: "About sampleBk005" (sampleBk005): only de. ` +
		`NOT SEARCHED, failed: "About sampleBk003" (sampleBk003): yt-dlp failed: broken; "About sampleBk006" (sampleBk006): none seen.`
	if out.Summary != want {
		t.Errorf("summary = %s\nwant      %s", out.Summary, want)
	}
}

// TestMomentsUnavailableVideo checks that the name yt-dlp makes up for a video
// it can't load is not passed off as a title.
func TestMomentsUnavailableVideo(t *testing.T) {
	f := newFixture(t, "")
	out := call[momentsOutput](t, f, "show_video_moments", map[string]any{"videos": []string{"vidGone0000"}, "phrase": "tape"})
	if v := out.Videos[0]; v.Status != momentFailed || v.Title != "" || !strings.Contains(v.Reason, "is unavailable") {
		t.Errorf("video = %+v", v)
	}
}

func TestMomentsRejectsBadInput(t *testing.T) {
	f := newFixture(t, "")
	ok := []string{"vidManual01"}
	for want, args := range map[string]map[string]any{
		"only allowed hostnames":    {"videos": []string{"vidManual01", "http://169.254.169.254/latest/meta-data/"}, "phrase": "tape"},
		"could not find a video id": {"videos": []string{"https://www.youtube.com/playlist?list=PL12"}, "phrase": "tape"},
		"videos":                    {"videos": videoIDs(7), "phrase": "tape"},
		"minItems":                  {"videos": []string{}, "phrase": "tape"},
		"phrase":                    {"videos": ok, "phrase": "  a "},
		"related":                   {"videos": ok, "phrase": "tape", "related": []string{"ab", "cd", "ef", "gh", "ij"}},
		"not a subtitle language":   {"videos": ok, "phrase": "tape", "lang": "--exec"},
	} {
		if msg := callErr(t, f, "show_video_moments", args); !strings.Contains(msg, want) {
			t.Errorf("%v: error = %q, want containing %q", args, msg, want)
		}
	}
	if n := f.backend.calls.Load(); n != 0 {
		t.Errorf("yt-dlp ran %d times for rejected input", n)
	}
}

// TestMomentsEndToEnd goes through the real runner and shares the cache with
// get_video_transcript.
func TestMomentsEndToEnd(t *testing.T) {
	f := newFixture(t, "")
	call[getTranscriptOutput](t, f, "get_video_transcript", map[string]any{"url": "vidManual01"})
	out := call[momentsOutput](t, f, "show_video_moments", map[string]any{"videos": []string{"vidManual01", "vidNoSubs00"}, "phrase": "Bookshelf"})
	if got := statuses(out); !slices.Equal(got, []string{momentSearched, momentNoCaptions}) || out.Videos[0].Mentions != 1 || !out.Complete {
		t.Errorf("out = %+v", out)
	}
	if n := f.backend.transcripts.Load(); n != 2 {
		t.Errorf("yt-dlp read %d transcripts, want 2: one was cached", n)
	}
}

func TestFindMoments(t *testing.T) {
	segs := func(lines ...string) []transcript.Segment {
		var out []transcript.Segment
		for i, l := range lines {
			out = append(out, transcript.Segment{Start: time.Duration(i) * 10 * time.Second, Text: l})
		}
		return out
	}
	long := strings.Repeat("and so on ", 40)
	for _, tc := range []struct {
		name, phrase string
		segs         []transcript.Segment
		mentions     int
		want         []momentOut
	}{
		{"across a line break, in a longer word", "Limit screw", segs("Hello there.", "Turn the limit", "screws now."), 1, []momentOut{{"00:10", 10, "Turn the limit screws now."}}},
		{"not in the middle of a word", "hanger", segs("The changer moved. A hanger bent."), 1, []momentOut{{"00:00", 0, "A hanger bent."}}},
		{"right after one inside a word", "so so", segs("It is also so so good."), 1, []momentOut{{"00:00", 0, "It is also so so good."}}},
		{"one quote for mentions side by side", "screw", segs("A screw is a screw. Fine.", "One more screw."), 3, []momentOut{{"00:00", 0, "A screw is a screw. Fine."}, {"00:10", 10, "One more screw."}}},
		{"either apostrophe", "don't", segs("I don’t know."), 1, []momentOut{{"00:00", 0, "I don’t know."}}},
		{"never as a pattern", "c++ (a.b)", segs("use c++ (a.b) or cccc axb"), 1, []momentOut{{"00:00", 0, "use c++ (a.b) or cccc axb"}}},
		{"no spaces between words", "自転車", segs("この自転車は速い"), 1, []momentOut{{"00:00", 0, "この自転車は速い"}}},
		{"no full stops", "needle", segs(long + "needle " + long), 1, []momentOut{{"00:00", 0, "…so on " + strings.TrimSpace(strings.Repeat("and so on ", 7)) + " needle " + strings.TrimSpace(strings.Repeat("and so on ", 12)) + " and so…"}}},
		{"not said", "needle", segs("hay"), 0, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, find, err := parsePhrase(tc.phrase)
			if err != nil {
				t.Fatal(err)
			}
			mentions, got := findMoments(tc.segs, find)
			if mentions != tc.mentions || !slices.Equal(got, tc.want) {
				t.Errorf("got %d, %+v\nwant %d, %+v", mentions, got, tc.mentions, tc.want)
			}
		})
	}
}

// FuzzQuoteAround checks that a quote always holds the match and never splits a
// character, whatever the captions look like.
func FuzzQuoteAround(f *testing.F) {
	f.Add("a. b? limit screw… c", "limit screw")
	f.Add(strings.Repeat("自転車", 200), "転")
	f.Fuzz(func(t *testing.T, text, phrase string) {
		text = strings.ToValidUTF8(text, "")
		_, find, err := parsePhrase(phrase)
		if err != nil {
			return
		}
		mentions, moments := findMoments([]transcript.Segment{{Text: text}}, find)
		if (mentions > 0) != (len(moments) > 0) {
			t.Fatalf("%d mentions, %d moments", mentions, len(moments))
		}
		for _, m := range moments {
			if !find.MatchString(m.Text) || strings.ToValidUTF8(m.Text, "") != m.Text || len(m.Text) > quoteBefore+quoteAfter+4*maxPhraseLength+len(text)/2 {
				t.Fatalf("quote %q does not hold %q", m.Text, phrase)
			}
		}
	})
}
