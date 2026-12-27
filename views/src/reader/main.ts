import "../shared/base.css";
import "./style.css";
import { startApp } from "../shared/host.ts";
import { drawReader } from "./view.ts";

const root = document.getElementById("root");
if (!root) throw new Error("reader.html has no #root");

startApp({
  name: "yt-dlp-mcp reader",
  root,
  loading: () => "Getting the transcript…",
  failed: "There is no transcript to show",
  draw: (result, host, args) => drawReader(root, result, host, args),
});
