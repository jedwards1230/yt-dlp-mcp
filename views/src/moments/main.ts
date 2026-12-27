import "../shared/base.css";
import "./style.css";
import { startApp } from "../shared/host.ts";
import { loading } from "./model.ts";
import { drawMoments } from "./view.ts";

const root = document.getElementById("root");
if (!root) throw new Error("moments.html has no #root");

startApp({
  name: "yt-dlp-mcp moments",
  root,
  loading,
  failed: "Couldn't search these videos.",
  draw: (result, host) => drawMoments(root, result, host),
});
