# The app pages

Source of the MCP Apps yt-dlp-mcp serves: one self-contained HTML file per app, in plain
TypeScript with no framework. What each app promises is in
[docs/CONTRACT.md](../docs/CONTRACT.md) §5.6.

## Build and test

With Node.js 24:

```bash
npm ci
npm run build   # type-checks, then writes ../internal/mcpserver/views/<app>.html
npm test
```

Commit the built files with their source. The Go binary embeds them, so `go build` needs no
Node, and the CI job `Views` fails when they do not match.

## Try a change

Build the pages, then point a local server at them. It reads them on every request, so after
another `npm run build` you only need to call the tool again:

```bash
YTDLP_MCP_VIEWS_DIR=$PWD/../internal/mcpserver/views \
YTDLP_MCP_YTDLP_PATH=$PWD/../internal/ytdlp/testdata/fake-yt-dlp \
  go run ../cmd/yt-dlp-mcp -addr 127.0.0.1:8080
```

Connect any client that supports MCP Apps, such as `examples/basic-host` in
[ext-apps](https://github.com/modelcontextprotocol/ext-apps), and call
`show_video_search`, `show_video_info`, `show_video_transcript` or `show_video_moments`.

## Layout

- `<app>.html`: the entry page of an app. `build.mjs` builds every one it finds.
- `src/<app>/`: `model.ts` holds what the app knows and says (no DOM), `view.ts` draws it,
  `main.ts` connects it to the client.
- `src/shared/`: for all apps. `host.ts` connects to the client and covers waiting, errors and
  cancellation; `dom.ts` builds elements and keeps keyboard focus across redraws; `queue.ts`
  limits concurrent tool calls; `video.ts` and `thumbnail.ts` handle links and pictures;
  `transcript.ts` reads captions page by page and `highlight.ts` finds a phrase in them;
  `message.ts` and `status.ts` send messages to the chat in the user's name;
  `problem.ts` turns an error into a sentence for the person;
  `base.css` maps the client's theme; `testing.ts` is the fake host for tests.

## Rules

- Titles, channels and errors come from the open web: put them in as text (`el` in `dom.ts`),
  never as HTML.
- Show a person no tool names, settings or yt-dlp output. A failure goes through `problem`.
- A button that sends a message starts with "Ask" and works once (`status.ts`).
- Use the client's colours only. The main button is `--main`, small accents are `--accent`.
- Avoid boxes that scroll by themselves: show a long list a page at a time (`pager.ts`).
- Hide an action the client cannot do (`canSendMessages`, `canOpenLinks`, `canCallTools`).
- Leave out what a site did not report. Never fill it in.
- Every `get_info` or transcript call takes one of the server's few yt-dlp slots. Ask only for
  what the user opened, and through a queue.
- Assume a sandbox that allows scripts and nothing else: submitting a `<form>` does nothing,
  browser storage and cookies throw, and `alert`, `confirm`, `prompt` and pop-ups are blocked.
  Use plain buttons, and open links through the client.
- The tool can run again while a page is open. Redraw through `mount`, which ignores a late
  answer for a page that has been replaced.
- Use no `vh` units: the client sizes the frame to the page. Stay under 1000 px high and work
  at 390 px wide.

## Add an app

1. Add `<app>.html` and `src/<app>/`, with tests.
2. Describe it in `internal/mcpserver/apps.go` and register it in `server.go`. List each image
   host by its exact origin.
3. Link a tool to it with `toolMeta`. A client opens the page on every call of that tool, so
   use one made for showing the result, not one the model calls while it works.
4. Extend `TestAppToolLinks` and `TestAppResources`, and update CONTRACT §5.6 and the README.
