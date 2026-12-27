import { el } from "./dom.ts";
import { thumbnailUrl, type VideoRef } from "./video.ts";

/**
 * YouTube answers for a missing thumbnail with a 120x90 grey picture, which
 * browsers draw like any other. A real one is 320 wide.
 */
const MISSING_WIDTH = 120;

/** A video's picture with its length in the corner. A plain shape stands in when there is no picture. */
export function thumbnail(video: VideoRef, label?: string): HTMLElement {
  const frame = el("span", { class: "pic" }, el("span", { class: "no-pic" }), label ? el("span", { class: "len" }, label) : null);
  const src = thumbnailUrl(video);
  if (src) {
    const image = el("img", { alt: "", decoding: "async", referrerpolicy: "no-referrer" });
    image.addEventListener("load", () => {
      if (image.naturalWidth > MISSING_WIDTH) frame.classList.add("loaded");
    });
    image.src = src;
    frame.prepend(image);
  }
  return frame;
}
