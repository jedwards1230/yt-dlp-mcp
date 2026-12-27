import "../shared/base.css";
import "./style.css";
import { startApp } from "../shared/host.ts";
import { drawInside } from "./view.ts";

const root = document.getElementById("root");
if (!root) throw new Error("inside.html has no #root");

startApp({
  name: "yt-dlp-mcp inside",
  root,
  loading: () => "Looking up the video…",
  failed: "Couldn't get this video.",
  draw: (result, host) => drawInside(root, result, host),
});
