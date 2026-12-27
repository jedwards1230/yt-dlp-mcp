package mcpserver

import (
	"context"
	"fmt"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/jedwards1230/yt-dlp-mcp/internal/mcpserver/views"
)

// app is one MCP App: a page a supporting host shows under the result of each
// tool that carries its toolMeta. The page is a ui:// resource and gets the
// tool's structured result from the host.
type app struct {
	// name is the page's file name in package views and the last part of its URI.
	name        string
	title       string
	description string
	// imageHosts are the only other sites the page may load anything from. The
	// host blocks the rest, so list exact origins and never a wildcard.
	imageHosts []string
}

var shortlistApp = app{
	name:        "shortlist",
	title:       "Pick from search results",
	description: "YouTube search results with thumbnails. The user keeps the good ones and sends them back to the chat.",
	imageHosts:  []string{"https://i.ytimg.com"},
}

var insideApp = app{
	name:        "inside",
	title:       "Look inside one video",
	description: "One video's chapters and description. The user opens a chapter to see how it starts, asks about it, or plays the video from there.",
	imageHosts:  []string{"https://i.ytimg.com"},
}

var momentsApp = app{
	name:        "moments",
	title:       "Find the moment",
	description: "Where several videos talk about something, with the words around it. The user looks for other phrases, plays a video from the moment, or asks for a summary.",
	imageHosts:  []string{"https://i.ytimg.com"},
}

var readerApp = app{
	name:        "reader",
	title:       "Read the transcript",
	description: "One video's transcript to read and search. The user picks a part to ask about, or plays the video from there.",
}

func (a app) uri() string { return "ui://yt-dlp-mcp/" + a.name }

// toolMeta links a tool to the app. A host opens the app on every call of that
// tool, so it belongs only on tools meant for showing something to the user.
func (a app) toolMeta() mcp.Meta {
	return mcp.Meta{"ui": map[string]any{"resourceUri": a.uri()}}
}

// resourceMeta tells the host what the page needs. It goes on both the listing
// and the content, since hosts differ in which one they read.
func (a app) resourceMeta() mcp.Meta {
	ui := map[string]any{"prefersBorder": true}
	if len(a.imageHosts) > 0 {
		ui["csp"] = map[string]any{"resourceDomains": a.imageHosts}
	}
	return mcp.Meta{"ui": ui}
}

func registerApp(srv *mcp.Server, src views.Source, a app) {
	srv.AddResource(&mcp.Resource{
		Meta: a.resourceMeta(), URI: a.uri(), Name: a.name, Title: a.title, Description: a.description, MIMEType: views.MIMEType,
	}, func(_ context.Context, _ *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
		html, err := src.HTML(a.name)
		if err != nil {
			return nil, fmt.Errorf("reading the %s app: %w", a.name, err)
		}
		return &mcp.ReadResourceResult{Contents: []*mcp.ResourceContents{
			{Meta: a.resourceMeta(), URI: a.uri(), MIMEType: views.MIMEType, Text: html},
		}}, nil
	})
}
