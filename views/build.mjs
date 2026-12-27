// Builds every app: each *.html next to this file becomes one self-contained
// file in the Go package that embeds it. One Vite run per app, because
// vite-plugin-singlefile can inline only a single entry point.
import { readdirSync } from "node:fs";
import path from "node:path";
import { build } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const here = import.meta.dirname;
const outDir = path.resolve(here, "../internal/mcpserver/views");

for (const page of readdirSync(here).filter((name) => name.endsWith(".html"))) {
  await build({
    root: here,
    configFile: false,
    logLevel: "warn",
    plugins: [viteSingleFile()],
    build: {
      target: "es2020",
      // New enough for light-dark(). For older targets it is rewritten to follow
      // the computer's setting, which is wrong when the chat uses the other theme.
      cssTarget: ["chrome123", "firefox120", "safari17.5"],
      outDir,
      // views.go and the other apps live there too.
      emptyOutDir: false,
      rollupOptions: { input: path.join(here, page) },
    },
  });
  console.log(`built internal/mcpserver/views/${page}`);
}
