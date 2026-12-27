/** @file Draws one video: its chapters to open, ask about or play, and its description. */

import { el, mount, type Child } from "../shared/dom.ts";
import { clock } from "../shared/format.ts";
import type { Host } from "../shared/host.ts";
import { pager } from "../shared/pager.ts";
import { problem, type Problem } from "../shared/problem.ts";
import { statusLine } from "../shared/status.ts";
import { thumbnail } from "../shared/thumbnail.ts";
import { transcript } from "../shared/transcript.ts";
import { isYouTube, lengthLabel, watchUrl } from "../shared/video.ts";
import { askAbout, length, opening, PAGE_SIZE, parseInfo, type Chapter } from "./model.ts";

type Opening = { state: "loading" } | { state: "ready"; words: string } | ({ state: "failed" } & Problem);

/** Returns false when `result` is not a video's details. */
export function drawInside(root: HTMLElement, result: unknown, host: Host): boolean {
  const info = parseInfo(result);
  if (!info) return false;
  const { chapters } = info;

  const address = watchUrl(info);
  const canAsk = host.canSendMessages && info.hasCaptions;
  const canRead = host.canCallTools && info.hasCaptions && address !== undefined;
  const captions = transcript(host, { url: address ?? info.url, lang: info.lang });
  const openings = new Map<number, Opening>();
  const status = statusLine(host);
  const picture = thumbnail(info, lengthLabel(info));
  let page = 0;
  let current: number | undefined;
  let describing = false;

  // The first words of a chapter need the transcript, one yt-dlp run, so nothing is read until a chapter is opened.
  const loadOpening = async (index: number, chapter: Chapter): Promise<void> => {
    if (!canRead || (openings.has(index) && openings.get(index)?.state !== "failed")) return;
    openings.set(index, { state: "loading" });
    try {
      let words = opening(captions.lines, chapter, captions.complete);
      while (words === undefined) {
        // A long video takes several pages. Stop when nobody is waiting for them any more.
        if (current !== index || !draw.current()) {
          openings.delete(index);
          return;
        }
        await captions.more();
        words = opening(captions.lines, chapter, captions.complete);
      }
      openings.set(index, { state: "ready", words });
    } catch (err) {
      openings.set(index, { state: "failed", ...problem(err, "Couldn't read the captions of this video.") });
    }
    if (current === index) draw();
  };

  const toggle = (index: number, chapter: Chapter): void => {
    current = current === index ? undefined : index;
    if (current !== undefined) {
      void loadOpening(index, chapter);
      // The two together could outgrow the chat's frame.
      describing = false;
    }
    draw();
  };

  const describe = (): void => {
    describing = !describing;
    if (describing) current = undefined;
    draw();
  };

  const turnTo = (next: number): void => {
    page = next;
    current = undefined;
    draw();
  };

  const openButton = (chapter?: Chapter): Child => {
    const link = watchUrl(info, chapter?.start);
    if (!link || !host.canOpenLinks) return null;
    const label = !isYouTube(info) ? "Open the video page" : chapter ? `Open at ${clock(chapter.start)}` : "Open on YouTube";
    return el("button", { "data-k": "open", onclick: () => status.open(link) }, label);
  };

  const openingLine = (index: number, chapter: Chapter): Child => {
    if (!info.hasCaptions) return el("p", { class: "muted" }, "This video has no captions, so Claude can't read this part.");
    const found = openings.get(index);
    if (!found) return null;
    if (found.state === "loading") return el("p", { class: "muted", role: "status" }, "Reading the captions…");
    if (found.state === "ready") {
      if (!found.words) return el("p", { class: "muted", role: "status" }, "Nothing is said in this part.");
      const origin = captions.translated ? "Automatic captions, translated by machine." : captions.automatic ? "From automatic captions." : undefined;
      return el("p", { class: "muted", role: "status" }, `“${found.words}”`, origin && el("span", { class: "sm origin" }, origin));
    }
    return el(
      "div",
      { class: "failed", role: "status" },
      el("p", { class: "bad" }, found.sentence),
      found.retry && el("button", { "data-k": "retry", "data-k-next": `c${index}`, onclick: () => { void loadOpening(index, chapter); draw(); } }, "Try again"),
    );
  };

  /** The buttons for the whole video or one chapter, with what became of them right below. */
  const actions = (key: string, label: string, chapter?: Chapter): Child => {
    const ask = canAsk && status.ask(key, label, () => askAbout(info, address, chapter));
    const link = openButton(chapter);
    return (ask || link) && el("div", { class: "actions" }, el("div", { class: "row" }, ask, link), status.under(key));
  };

  const row = (chapter: Chapter, index: number): HTMLElement => {
    const expanded = current === index;
    const parts = [
      el("span", { class: "time" }, clock(chapter.start)),
      el("span", { class: expanded ? "t" : "cut" }, chapter.title),
      el("span", { class: "muted sm" }, chapter.end === undefined ? "" : length(chapter.end - chapter.start)),
    ];
    // Without captions, links or messages there would be nothing inside.
    const opens = canRead || canAsk || host.canOpenLinks;
    return el(
      "li",
      { "aria-label": chapter.title },
      opens
        ? el("button", { class: "c", "data-k": `c${index}`, "aria-expanded": String(expanded), onclick: () => toggle(index, chapter) }, ...parts)
        : el("div", { class: "c" }, ...parts),
      expanded &&
        el("div", { class: "in" }, openingLine(index, chapter), actions(String(index), "Ask about this part", chapter)),
    );
  };

  const description = (): Child =>
    info.description && el("div", { class: "desc sm", "data-s": "desc", tabindex: 0, role: "region", "aria-label": "Description" }, info.description);

  const withChapters = (): Child[] => {
    const from = page * PAGE_SIZE;
    const { back, next } = pager(page, chapters.length, PAGE_SIZE);
    return [
      el("ul", { class: chapters.some(({ start }) => start >= 3600) ? "chapters hours" : "chapters", "aria-label": "Chapters" }, ...chapters.slice(from, from + PAGE_SIZE).map((chapter, i) => row(chapter, from + i))),
      info.moreChapters && !next && el("p", { class: "muted sm" }, `Only the first ${chapters.length} chapters are listed.`),
      (back || next || info.description) &&
        el(
          "div",
          { class: "ft" },
          back && el("button", { class: "plain", "data-k": "back", "data-k-next": "next", onclick: () => turnTo(page - 1) }, back),
          next && el("button", { class: "plain", "data-k": "next", "data-k-next": "back", onclick: () => turnTo(page + 1) }, next),
          info.description && el("button", { class: "plain last", "data-k": "describe", "aria-expanded": String(describing), onclick: describe }, describing ? "Hide description" : "Show description"),
        ),
      describing && description(),
    ];
  };

  const withoutChapters = (): Child[] => [
    el(
      "div",
      { class: "whole" },
      el("p", { class: "muted" }, info.hasCaptions ? "This video has no chapters." : "This video has no chapters, and no captions for Claude to read."),
      actions("video", "Ask for a summary"),
    ),
    description(),
  ];

  const draw = mount(root, () => [
    el("div", { class: "top" }, picture, el("div", {}, el("p", { class: "t" }, info.title), ...info.facts.map((line) => el("p", { class: "muted sm" }, line)))),
    ...(chapters.length ? withChapters() : withoutChapters()),
  ]);
  return true;
}
