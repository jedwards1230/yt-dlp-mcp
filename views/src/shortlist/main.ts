import "../shared/base.css";
import "./style.css";
import { clip } from "../shared/format.ts";
import { startApp } from "../shared/host.ts";
import { text } from "../shared/result.ts";
import { drawShortlist } from "./view.ts";

const root = document.getElementById("root");
if (!root) throw new Error("shortlist.html has no #root");

startApp({
  name: "yt-dlp-mcp shortlist",
  root,
  loading: (args) => {
    const query = text(args.query);
    return query ? `Searching YouTube for “${clip(query, 200)}”…` : "Searching YouTube…";
  },
  failed: "The search didn't work.",
  draw: (result, host) => drawShortlist(root, result, host),
});
