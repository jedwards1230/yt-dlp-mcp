package mcpserver

import (
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/jedwards1230/yt-dlp-mcp/internal/mcpserver/views"
	"github.com/jedwards1230/yt-dlp-mcp/internal/transcript"
	"github.com/jedwards1230/yt-dlp-mcp/internal/urlguard"
	"github.com/jedwards1230/yt-dlp-mcp/internal/ytdlp"
)

// uiMeta decodes the "ui" entry of a _meta map as a host would read it.
func uiMeta(t *testing.T, meta mcp.Meta) map[string]any {
	t.Helper()
	ui, _ := meta["ui"].(map[string]any)
	return ui
}

// TestAppToolLinks checks that only the tool made for showing results opens an
// app. A host opens a linked app on every call, and the model calls
// search_videos and get_info many times while it works.
func TestAppToolLinks(t *testing.T) {
	f := newFixture(t, "")
	want := map[string]string{
		"show_video_search":     "ui://yt-dlp-mcp/shortlist",
		"show_video_info":       "ui://yt-dlp-mcp/inside",
		"show_video_transcript": "ui://yt-dlp-mcp/reader",
		"show_video_moments":    "ui://yt-dlp-mcp/moments",
	}
	for tool, err := range f.session.Tools(t.Context(), nil) {
		if err != nil {
			t.Fatal(err)
		}
		got, _ := uiMeta(t, tool.Meta)["resourceUri"].(string)
		if got != want[tool.Name] {
			t.Errorf("%s opens %q, want %q", tool.Name, got, want[tool.Name])
		}
	}
}

// TestAppResources reads each app through the real endpoint and pins the sites
// it may load from: a wider list would let a page talk to more of the web.
func TestAppResources(t *testing.T) {
	f := newFixture(t, "")
	thumbnails := map[string]any{
		"prefersBorder": true,
		"csp":           map[string]any{"resourceDomains": []any{"https://i.ytimg.com"}},
	}
	wantUI := map[string]map[string]any{
		"ui://yt-dlp-mcp/shortlist": thumbnails,
		"ui://yt-dlp-mcp/inside":    thumbnails,
		"ui://yt-dlp-mcp/reader":    {"prefersBorder": true}, // loads nothing from anywhere
		"ui://yt-dlp-mcp/moments":   thumbnails,
	}
	listed := 0
	for res, err := range f.session.Resources(t.Context(), nil) {
		if err != nil {
			t.Fatal(err)
		}
		listed++
		read, err := f.session.ReadResource(t.Context(), &mcp.ReadResourceParams{URI: res.URI})
		if err != nil {
			t.Fatalf("reading %s: %v", res.URI, err)
		}
		if len(read.Contents) != 1 {
			t.Fatalf("%s has %d contents, want 1", res.URI, len(read.Contents))
		}
		content := read.Contents[0]
		if res.MIMEType != "text/html;profile=mcp-app" || content.MIMEType != res.MIMEType {
			t.Errorf("%s MIME types = %q listed, %q read", res.URI, res.MIMEType, content.MIMEType)
		}
		for where, meta := range map[string]mcp.Meta{"listing": res.Meta, "content": content.Meta} {
			if got := uiMeta(t, meta); !reflect.DeepEqual(got, wantUI[res.URI]) {
				t.Errorf("%s ui metadata in the %s = %v, want %v", res.URI, where, got, wantUI[res.URI])
			}
		}
		if html, err := (views.Source{}).HTML(res.Name); err != nil || content.Text != html {
			t.Errorf("%s does not serve the embedded %s page (%v)", res.URI, res.Name, err)
		}
	}
	if listed != len(wantUI) {
		t.Errorf("listed %d apps, want %d", listed, len(wantUI))
	}
}

// TestAppImageHosts ties the two halves together: a page builds its thumbnail
// addresses itself, and a host blocks any the server did not declare.
func TestAppImageHosts(t *testing.T) {
	for _, a := range []app{shortlistApp, insideApp, momentsApp} {
		html, err := views.Source{}.HTML(a.name)
		if err != nil {
			t.Fatal(err)
		}
		for _, host := range a.imageHosts {
			if !strings.Contains(html, host) {
				t.Errorf("the %s page never uses the declared image host %s", a.name, host)
			}
		}
	}
}

// TestShowSearchTool checks that show_video_search answers exactly like
// search_videos, text included, so a client without app support loses nothing.
func TestShowSearchTool(t *testing.T) {
	f := newFixture(t, "")
	args := map[string]any{"query": "bookshelf", "limit": 3}
	var results []string
	for _, tool := range []string{"search_videos", "show_video_search"} {
		res, err := f.session.CallTool(t.Context(), &mcp.CallToolParams{Name: tool, Arguments: args})
		if err != nil || res.IsError {
			t.Fatalf("%s failed: %v %+v", tool, err, res)
		}
		raw, err := json.Marshal([]any{res.Content, res.StructuredContent})
		if err != nil {
			t.Fatal(err)
		}
		results = append(results, string(raw))
	}
	if results[0] != results[1] {
		t.Errorf("results differ:\n%s\n%s", results[0], results[1])
	}
	if out := call[searchOutput](t, f, "show_video_search", map[string]any{"query": "bookshelf"}); out.Limit != 8 {
		t.Errorf("default limit = %d, want 8", out.Limit)
	}
	if msg := callErr(t, f, "show_video_search", map[string]any{"query": " "}); !strings.Contains(msg, "query is required") {
		t.Errorf("empty query error = %q", msg)
	}
}

// TestShowInfoTool checks that show_video_info answers exactly like get_info
// with the whole description, text included, so a client without app support
// loses nothing.
func TestShowInfoTool(t *testing.T) {
	f := newFixture(t, "")
	var results []string
	for tool, args := range map[string]map[string]any{
		"get_info":        {"url": "vidManual01", "full_description": true},
		"show_video_info": {"url": "vidManual01"},
	} {
		res, err := f.session.CallTool(t.Context(), &mcp.CallToolParams{Name: tool, Arguments: args})
		if err != nil || res.IsError {
			t.Fatalf("%s failed: %v %+v", tool, err, res)
		}
		raw, err := json.Marshal([]any{res.Content, res.StructuredContent})
		if err != nil {
			t.Fatal(err)
		}
		results = append(results, string(raw))
	}
	if results[0] != results[1] {
		t.Errorf("results differ:\n%s\n%s", results[0], results[1])
	}
}

// TestShowTranscriptTool checks that show_video_transcript returns the first timed
// page of what get_video_transcript returns, with the chapters, and that the
// reader app's later pages come from the same yt-dlp run.
func TestShowTranscriptTool(t *testing.T) {
	f := newFixture(t, "")
	shown := call[showTranscriptOutput](t, f, "show_video_transcript", map[string]any{"url": "vidManual01"})
	plain := call[getTranscriptOutput](t, f, "get_video_transcript", map[string]any{
		"url": "vidManual01", "timestamps": true, "limit": showTranscriptPage,
	})
	if shown.getTranscriptOutput != plain {
		t.Errorf("page = %+v, want %+v", shown.getTranscriptOutput, plain)
	}
	if !strings.HasPrefix(shown.Text, "[00:") {
		t.Errorf("text has no times: %q", shown.Text)
	}
	want := []chapterOut{{Start: "00:00", EndSeconds: 95, Title: "Intro"}, {Start: "01:35", StartSeconds: 95, EndSeconds: 754, Title: "Assembly"}}
	if !slices.Equal(shown.Chapters, want) {
		t.Errorf("chapters = %+v, want %+v", shown.Chapters, want)
	}
	if n := f.backend.calls.Load(); n != 1 {
		t.Errorf("yt-dlp ran %d times, want 1", n)
	}
	if msg := callErr(t, f, "show_video_transcript", map[string]any{"url": "vidNoSubs00"}); !strings.HasPrefix(msg, "no subtitles in language") {
		t.Errorf("error without captions = %q", msg)
	}
}

// TestShowTranscriptPage checks that only the first page goes to the model: a
// long transcript is read in the app.
func TestShowTranscriptPage(t *testing.T) {
	var data strings.Builder
	data.WriteString("WEBVTT\n")
	for i := range showTranscriptPage + 50 {
		fmt.Fprintf(&data, "\n00:%02d:%02d.000 --> 00:59:59.000\nline %d\n", i/60, i%60, i)
	}
	allow, err := urlguard.NewAllowlist(urlguard.DefaultHosts)
	if err != nil {
		t.Fatal(err)
	}
	s := &server{
		backend: &stubBackend{file: ytdlp.SubtitleFile{Info: ytdlp.VideoInfo{ID: "x"}, Lang: "en", Format: transcript.FormatVTT, Data: []byte(data.String())}},
		allow:   allow, cache: newTranscriptCache(time.Minute, 2, 1<<20, time.Now), log: discardLogger(),
	}
	_, out, err := s.showTranscript(t.Context(), nil, showTranscriptInput{URL: "dQw4w9WgXcQ"})
	if err != nil {
		t.Fatal(err)
	}
	if out.Returned != showTranscriptPage || !out.HasMore || out.TotalSegments != showTranscriptPage+50 {
		t.Errorf("returned %d of %d, more = %v", out.Returned, out.TotalSegments, out.HasMore)
	}
	// The app reads on with the track it was shown, not with this call's arguments.
	s.backend = &stubBackend{}
	_, rest, err := s.getTranscript(t.Context(), nil, getTranscriptInput{URL: out.URL, Lang: out.Lang, Source: out.Source, Offset: out.NextOffset})
	if err != nil || rest.Returned != 50 {
		t.Errorf("rest: returned %d, err = %v, want 50 lines from the cache", rest.Returned, err)
	}
}

// TestChaptersAreBounded checks that a video can't flood the answer with
// chapters, long titles or impossible times.
func TestChaptersAreBounded(t *testing.T) {
	chapters := slices.Repeat([]ytdlp.Chapter{{StartTime: 1e300, EndTime: -5, Title: strings.Repeat("é", maxChapterTitle+1)}}, maxChapters+1)
	out, truncated := chaptersOut(chapters)
	if len(out) != maxChapters || !truncated {
		t.Fatalf("got %d chapters, truncated = %v", len(out), truncated)
	}
	want := chapterOut{Start: "2777:46:40", StartSeconds: maxChapterSecond, Title: strings.Repeat("é", maxChapterTitle-1) + "…"}
	if out[0] != want {
		t.Errorf("chapter = %+v, want %+v", out[0], want)
	}
	if got := chapterSecond(math.NaN()); got != 0 {
		t.Errorf("chapterSecond(NaN) = %d, want 0", got)
	}
	if out, truncated := chaptersOut(chapters[:maxChapters]); len(out) != maxChapters || truncated {
		t.Errorf("exactly the limit: %d chapters, truncated = %v", len(out), truncated)
	}
}
