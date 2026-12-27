/** @file Draws the shortlist: search results to look over, keep, and hand back to the chat. */

import { el, mount, showState, type Child } from "../shared/dom.ts";
import { clip, plural } from "../shared/format.ts";
import type { Host } from "../shared/host.ts";
import { createQueue } from "../shared/queue.ts";
import { thumbnail } from "../shared/thumbnail.ts";
import { isYouTube, watchUrl } from "../shared/video.ts";
import { ask, details, facts, lengthLabel, PAGE_SIZE, pager, parseSearch, type Video } from "./model.ts";

/** Two of the server's four yt-dlp slots (its default), so the model's own calls still get through. */
const INFO_CALLS = 2;
// One for the page, not one per search, or a new search would add its own two on top.
const queue = createQueue(INFO_CALLS);

type Info = { state: "loading" } | { state: "ready"; line: string } | { state: "failed"; reason: string };

/** Returns false when `result` is not a search result. */
export function drawShortlist(root: HTMLElement, result: unknown, host: Host): boolean {
  const search = parseSearch(result);
  if (!search) return false;
  const { videos } = search;
  if (videos.length === 0) {
    showState(root, search.query ? `No videos found for “${clip(search.query, 200)}”` : "No videos found", "Ask Claude to search with other words.");
    return true;
  }

  const kept = new Set<string>();
  const infos = new Map<string, Info>();
  const pictures = new Map<string, HTMLElement>();
  let page = 0;
  let openId: string | undefined;
  let sending = false;
  // One live region for the whole visit, or screen readers miss what appears in it.
  const status = el("p", { class: "sent", role: "status" });

  // Built when its page is first shown, then reused, so drawing again does not load the picture again.
  const pictureOf = (video: Video): HTMLElement => {
    const picture = pictures.get(video.id) ?? thumbnail(video, lengthLabel(video));
    pictures.set(video.id, picture);
    return picture;
  };

  const say = (...parts: Child[]): void => {
    status.replaceChildren(...parts.filter((part) => part instanceof Node || typeof part === "string"));
  };

  // Dates, chapters and captions take one yt-dlp run per video, so only an opened row asks for them.
  const loadInfo = async (video: Video): Promise<void> => {
    const url = watchUrl(video);
    if (!host.canCallTools || !url || (infos.has(video.id) && infos.get(video.id)?.state !== "failed")) return;
    infos.set(video.id, { state: "loading" });
    try {
      const info = await queue(
        () => host.callTool("get_info", { url }),
        () => openId === video.id && root.contains(status),
      );
      if (info === undefined && openId !== video.id) infos.delete(video.id);
      else infos.set(video.id, { state: "ready", line: details(info) });
    } catch (err) {
      infos.set(video.id, { state: "failed", reason: clip(err instanceof Error ? err.message : String(err), 200) });
    }
    if (openId === video.id) draw();
  };

  const toggle = (video: Video): void => {
    openId = openId === video.id ? undefined : video.id;
    if (openId) void loadInfo(video);
    if (!sending) say();
    draw();
  };

  const keep = (video: Video): void => {
    if (!kept.delete(video.id)) kept.add(video.id);
    if (!sending) say();
    draw();
  };

  const turnTo = (next: number): void => {
    page = next;
    openId = undefined;
    draw();
  };

  const send = async (): Promise<void> => {
    if (sending || kept.size === 0) return;
    const { message, shown } = ask(videos.filter((video) => kept.has(video.id)), watchUrl);
    sending = true;
    // An opened row and the sent message together could outgrow the chat's frame.
    openId = undefined;
    draw();
    say("Sending to chat…");
    try {
      await host.sendMessage(message);
      say(el("b", {}, "Sent to chat: "), shown);
    } catch {
      say(el("span", { class: "bad" }, "The chat didn't take the message. Your picks are still here."));
    } finally {
      sending = false;
    }
  };

  const open = (url: string): void => {
    say();
    host.openLink(url).catch(() => say(el("span", { class: "bad" }, "The link wasn't opened.")));
  };

  const infoLine = (video: Video): Child => {
    const info = infos.get(video.id);
    if (!info) return null;
    if (info.state === "loading") return el("p", { class: "sm muted", role: "status" }, "Looking up the date, chapters and captions…");
    if (info.state === "ready") return el("p", { class: "sm", role: "status" }, info.line);
    return el(
      "div",
      { class: "failed", role: "status" },
      el("p", { class: "sm" }, el("span", { class: "bad" }, "Couldn't get the details. "), info.reason),
      el("button", { "data-k": "retry", "data-k-next": `t${video.id}`, onclick: () => { void loadInfo(video); draw(); } }, "Try again"),
    );
  };

  const row = (video: Video): HTMLElement => {
    const expanded = openId === video.id;
    const address = watchUrl(video);
    const link = host.canOpenLinks ? address : undefined;
    const picture = pictureOf(video);
    const canOpen = address !== undefined && (host.canCallTools || host.canOpenLinks);
    return el(
      "li",
      {},
      el(
        "div",
        { class: "r" },
        // The title next to it does the same, so the keyboard skips the picture.
        canOpen ? el("button", { class: "bare", tabindex: -1, "data-k": `p${video.id}`, "aria-label": `Details for ${video.title}`, onclick: () => toggle(video) }, picture) : picture,
        el(
          "div",
          {},
          canOpen
            ? el("button", { class: "bare t", "data-k": `t${video.id}`, "aria-expanded": String(expanded), onclick: () => toggle(video) }, el("span", { class: expanded ? "" : "cut" }, video.title))
            : el("p", { class: "t" }, video.title),
          el("p", { class: "muted sm" }, facts(video)),
        ),
        host.canSendMessages &&
          el(
            "button",
            { class: "k", "data-k": `k${video.id}`, "aria-pressed": String(kept.has(video.id)), "aria-label": `Keep ${video.title}`, onclick: () => keep(video) },
            kept.has(video.id) ? "Kept" : "Keep",
          ),
      ),
      expanded &&
        el(
          "div",
          { class: "more" },
          infoLine(video),
          link && el("div", {}, el("button", { "data-k": "open", onclick: () => open(link) }, isYouTube(video) ? "Open on YouTube" : "Open the video page")),
        ),
    );
  };

  const bottom = (): Child => {
    const { back, next } = pager(page, videos.length);
    if (!back && !next && !host.canSendMessages) return null;
    return el(
      "div",
      { class: "bot" },
      el(
        "div",
        { class: "pages" },
        back && el("button", { class: "plain", "data-k": "back", "data-k-next": "next", onclick: () => turnTo(page - 1) }, back),
        next && el("button", { class: "plain", "data-k": "next", "data-k-next": "back", onclick: () => turnTo(page + 1) }, next),
      ),
      host.canSendMessages &&
        el("button", { class: "primary", "data-k": "go", disabled: kept.size === 0, onclick: () => void send() }, kept.size ? `Ask Claude about ${plural(kept.size, "video")}` : "Keep some first"),
    );
  };

  const draw = mount(root, () => [
    el("ul", { class: "list", "aria-label": search.query ? `Videos found for ${search.query}` : "Videos found" }, ...videos.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(row)),
    status,
    bottom(),
  ]);
  return true;
}
