package views

import (
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

var (
	styleRe    = regexp.MustCompile(`(?s)<style[^>]*>(.*?)</style>`)
	viewportRe = regexp.MustCompile(`\d(?:[sld]?v(?:h|b|min|max))\b`)
	scriptRe   = regexp.MustCompile(`(?is)(<script\b[^>]*>).*?</script>`)
	externalRe = regexp.MustCompile(`(?i)<(?:script|link|img|iframe)\b[^>]*\b(?:src|href)\s*=`)
)

// TestPages checks what every host needs from every built page: all code and
// styles inside the one file, and no height taken from the frame, which hosts
// size to the content.
func TestPages(t *testing.T) {
	pages, err := fs.Glob(embedded, "*.html")
	if err != nil || len(pages) == 0 {
		t.Fatalf("embedded pages = %v, %v", pages, err)
	}
	for _, page := range pages {
		t.Run(page, func(t *testing.T) {
			html, err := Source{}.HTML(strings.TrimSuffix(page, ".html"))
			if err != nil {
				t.Fatal(err)
			}
			// Script bodies may mention tags in strings; their opening tags still count.
			if m := externalRe.FindString(scriptRe.ReplaceAllString(html, "$1</script>")); m != "" {
				t.Errorf("loads something from outside the file: %s", m)
			}
			styles := styleRe.FindAllStringSubmatch(html, -1)
			if len(styles) == 0 {
				t.Fatal("no inlined styles")
			}
			// An older cssTarget in views/build.mjs rewrites light-dark() to follow
			// the computer's setting instead of the chat's theme.
			if !strings.Contains(html, "light-dark(") || strings.Contains(html, "lightningcss-light") {
				t.Error("light-dark() was rewritten: colors no longer follow the chat's theme")
			}
			for _, s := range styles {
				if m := viewportRe.FindString(s[1]); m != "" {
					t.Errorf("uses a viewport height unit (…%s)", m)
				}
			}
		})
	}
}

func TestDirOverride(t *testing.T) {
	dir := t.TempDir()
	src := Source{Dir: dir}
	if _, err := src.HTML("shortlist"); err == nil {
		t.Fatal("a page missing from Dir must be an error, not the embedded copy")
	}
	for _, want := range []string{"first build", "second build"} {
		if err := os.WriteFile(filepath.Join(dir, "shortlist.html"), []byte(want), 0o600); err != nil {
			t.Fatal(err)
		}
		if got, err := src.HTML("shortlist"); err != nil || got != want {
			t.Fatalf("HTML = %q, %v; want %q", got, err, want)
		}
	}
}
