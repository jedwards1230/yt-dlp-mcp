// Package views holds the built MCP Apps, one self-contained HTML file per app.
//
// The files are built from the TypeScript project in views/ at the repository
// root (see views/README.md) and committed, so `go build` and the image need no
// Node. CI rebuilds them and fails when a committed file is stale.
package views

import (
	"embed"
	"io/fs"
	"os"
)

// MIMEType marks a resource as an MCP App. Hosts show a page only when its type
// is exactly this.
const MIMEType = "text/html;profile=mcp-app"

//go:embed *.html
var embedded embed.FS

// Source says where pages come from. The zero value serves the embedded ones.
type Source struct {
	// Dir, when set, is read on every request instead, so a rebuilt page shows
	// up without restarting the server.
	Dir string
}

// HTML returns the page called name, without the .html ending.
func (s Source) HTML(name string) (string, error) {
	var files fs.FS = embedded
	if s.Dir != "" {
		files = os.DirFS(s.Dir)
	}
	b, err := fs.ReadFile(files, name+".html")
	return string(b), err
}
