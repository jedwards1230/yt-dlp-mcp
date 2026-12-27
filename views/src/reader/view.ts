/** @file Draws a transcript to read, search, ask about and play from. */

import { el, mount } from "../shared/dom.ts";
import { clock, plural } from "../shared/format.ts";
import { marked, matcher } from "../shared/highlight.ts";
import type { Host } from "../shared/host.ts";
import { problem, type Problem } from "../shared/problem.ts";
import { statusLine } from "../shared/status.ts";
import { transcript } from "../shared/transcript.ts";
import { isYouTube, watchUrl } from "../shared/video.ts";
import { askAbout, origin, paragraphs, parseReading, type Paragraph } from "./model.ts";

/** How close to the end of the text, in pixels, the next page is read. */
const AHEAD = 600;
/** How much of a part, in pixels, has to show for it to count as on screen. */
const EDGE = 28;

interface Row {
  paragraph: Paragraph;
  nodes: HTMLElement[];
  box: HTMLElement;
  time: HTMLElement;
  words: HTMLElement;
}

/** Returns false when `result` is not a transcript. */
export function drawReader(root: HTMLElement, result: unknown, host: Host): boolean {
  const reading = parseReading(result);
  if (!reading || reading.first.lines.length === 0) return false;

  const address = watchUrl(reading);
  const captions = transcript(host, { url: address ?? reading.url, ...reading.track }, reading.first);
  const canOpen = host.canOpenLinks && address !== undefined;
  const picks = canOpen || host.canSendMessages;
  const status = statusLine(host);

  // A transcript can have thousands of paragraphs, so each is drawn once and changed in place.
  const rows: Row[] = [];
  /** The part the buttons act on. */
  let selected = 0;
  let match: RegExp | undefined;
  let hits: HTMLElement[] = [];
  let hit = 0;
  let failure: Problem | undefined;
  /** How many caption lines the rows hold. */
  let drawn = 0;
  let ahead: Promise<void> | undefined;
  let all: Promise<void> | undefined;

  const tail = el("div", { class: "tail sm muted", role: "status" });
  const text = el("div", { class: "text", tabindex: 0, role: "region", "aria-label": `Transcript of ${reading.title}`, onscroll: () => { follow(); readAhead(); }, onkeydown: (event) => walk(event) }, tail);
  const found = el("span", { class: "sm muted found", role: "status" });
  const search = el("input", {
    type: "search",
    placeholder: "Search what was said",
    "aria-label": "Search what was said",
    oninput: () => {
      match = matcher(search.value);
      hit = 0;
      for (const row of rows) mark(row);
      showHits(true);
      if (match) readAll();
    },
    onkeydown: (event) => {
      if ((event as KeyboardEvent).key === "Enter") step((event as KeyboardEvent).shiftKey ? -1 : 1);
    },
  });
  const previous = el("button", { "data-k": "previous", "aria-label": "Previous match", onclick: () => step(-1) }, "↑");
  const following = el("button", { "data-k": "following", "aria-label": "Next match", onclick: () => step(1) }, "↓");
  /** Holds the Ask button of the selected part. */
  const ask = el("div", { class: "ask" });
  const open = el("button", { "data-k": "open", onclick: () => status.open(watchUrl(reading, rows[selected]!.paragraph.at)!) });

  const mark = ({ words, paragraph }: Row): void => {
    const parts = marked(paragraph.text, match);
    // Leaves the many paragraphs without a match, now and before, alone.
    if (parts.length > 1 || words.childNodes.length !== 1) words.replaceChildren(...(parts as (Node | string)[]));
  };

  const select = (index: number): void => {
    for (const at of [selected, index]) {
      const row = rows[at];
      row?.box.classList.toggle("on", picks && at === index);
      if (!picks || !row) continue;
      row.time.setAttribute("aria-pressed", String(at === index));
      // One stop for the Tab key, however many parts there are; the arrow keys go from one to the next.
      row.time.tabIndex = at === index ? 0 : -1;
    }
    selected = index;
    const { paragraph } = rows[index]!;
    if (host.canSendMessages) {
      const focused = ask.contains(document.activeElement);
      const button = status.ask(String(index), "Ask about this part", () => askAbout(reading, address, paragraph));
      ask.replaceChildren(button, status.under(String(index)));
      if (focused) button.focus({ preventScroll: true });
    }
    open.textContent = isYouTube(reading) ? `Open at ${clock(paragraph.at)}` : "Open the video page";
  };

  /**
   * Keeps the selected part on screen: once it is scrolled away, the first part
   * that starts in view takes over, so the buttons never act on words out of sight.
   */
  const follow = (): void => {
    const { top, bottom } = text.getBoundingClientRect();
    const now = rows[selected]?.box.getBoundingClientRect();
    if (!picks || !now || (now.bottom > top + EDGE && now.top < bottom - EDGE)) return;
    let [low, high] = [0, rows.length - 1];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (rows[middle]!.box.getBoundingClientRect().top < top - 1) low = middle + 1;
      else high = middle;
    }
    // A long part can fill the box without starting in it.
    if (low > 0 && rows[low]!.box.getBoundingClientRect().top > bottom - EDGE) low -= 1;
    if (low !== selected) select(low);
  };

  /** The arrow keys, while a part's time has the focus. On the text itself they scroll. */
  const walk = (event: Event): void => {
    const by = { ArrowUp: -1, ArrowDown: 1 }[(event as KeyboardEvent).key];
    const to = by === undefined || rows[selected]?.time !== document.activeElement ? undefined : rows[selected + by];
    if (!to) return;
    event.preventDefault();
    select(selected + by!);
    to.time.focus({ preventScroll: true });
    const [outer, inner] = [text.getBoundingClientRect(), to.box.getBoundingClientRect()];
    if (inner.top < outer.top || inner.bottom > outer.bottom) center(to.box);
  };

  const rowOf = (paragraph: Paragraph, index: number): Row => {
    const pick = (): void => select(index);
    const label = clock(paragraph.at);
    const time = picks ? el("button", { class: "bare time", "data-k": `p${index}`, "aria-label": `Pick the part at ${label}`, "aria-pressed": "false", tabindex: -1 }, label) : el("span", { class: "time" }, label);
    const words = el("p", {}, paragraph.text);
    // One listener for the button and the words around it.
    const box = el("div", { class: picks ? "part pick" : "part", onclick: picks ? pick : undefined }, time, words);
    return { paragraph, box, time, words, nodes: paragraph.heading === undefined ? [box] : [el("h2", {}, paragraph.heading), box] };
  };

  /** Adds what has been read since the last time. The last paragraph may have been cut off by the end of a page, so it is drawn again. */
  const grow = (): void => {
    const cut = rows.pop();
    const focused = cut?.time === document.activeElement;
    for (const node of cut?.nodes ?? []) node.remove();
    for (const paragraph of paragraphs(captions.lines, reading.chapters).slice(rows.length)) {
      const row = rowOf(paragraph, rows.length);
      if (match) mark(row);
      rows.push(row);
      tail.before(...row.nodes);
    }
    drawn = captions.lines.length;
    select(Math.min(selected, rows.length - 1));
    if (focused) rows[selected]!.time.focus({ preventScroll: true });
    showTail();
  };

  const showTail = (): void => {
    if (captions.complete) return tail.replaceChildren();
    if (!host.canCallTools) return tail.replaceChildren(`These are the first ${plural(captions.lines.length, "caption line")} of ${captions.total}. This chat app can't load the rest here.`);
    if (failure === undefined) return tail.replaceChildren("Loading more…");
    tail.replaceChildren(el("span", { class: "bad" }, failure.sentence), ...(failure.retry ? [el("button", { "data-k": "retry", onclick: retry }, "Try again")] : []));
  };

  /** Whether there is a next page, and it can be had. */
  const canRead = (): boolean => !captions.complete && host.canCallTools && failure === undefined;

  const showHits = (jump: boolean): void => {
    hits = [...text.querySelectorAll("mark")];
    const more = !captions.complete;
    const reads = canRead();
    found.textContent = !match
      ? ""
      : hits.length
        ? `${hit + 1} of ${hits.length}${more ? (reads ? "…" : " so far") : ""}`
        : reads
          ? "Searching…"
          : more
            ? "Not found so far"
            : "Not found";
    for (const node of [found, previous, following]) node.toggleAttribute("hidden", !match);
    for (const button of [previous, following]) button.toggleAttribute("disabled", hits.length === 0);
    hits.forEach((node, i) => node.classList.toggle("now", i === hit));
    const now = hits[hit];
    if (!jump || !now) return;
    center(now);
    const holder = rows.findIndex(({ box }) => box.contains(now));
    if (holder >= 0) select(holder);
  };

  /** Scrolls the text only. scrollIntoView would move the chat around the page as well. */
  const center = (node: HTMLElement): void => {
    const [outer, inner] = [text.getBoundingClientRect(), node.getBoundingClientRect()];
    text.scrollTop += inner.top - outer.top - (outer.height - inner.height) / 2;
  };

  const step = (by: number): void => {
    if (hits.length === 0) return;
    hit = (hit + by + hits.length) % hits.length;
    showHits(true);
  };

  /** Reads one more page. False when there is none, or it can't be had. */
  const more = async (): Promise<boolean> => {
    if (!canRead()) return false;
    try {
      await captions.more();
    } catch (err) {
      failure = problem(err, "Couldn't load the rest of the transcript.");
    }
    if (!root.contains(text)) return false;
    const none = hits.length === 0;
    // The page may have been asked for twice, for scrolling and for a search.
    if (captions.lines.length > drawn) grow();
    else showTail();
    showHits(none);
    return failure === undefined;
  };

  const readWhile = async (wanted: () => boolean): Promise<void> => {
    while (wanted() && (await more()));
  };

  // Scrolling and typing call these many times a second; each reads once at a time.
  const readAhead = (): void => {
    if (canRead()) ahead ??= readWhile(() => text.scrollHeight - text.scrollTop - text.clientHeight < AHEAD).finally(() => (ahead = undefined));
  };

  /** A search has to cover the whole video, so it reads the rest. */
  const readAll = (): void => {
    if (canRead()) all ??= readWhile(() => match !== undefined).finally(() => (all = undefined));
  };

  const retry = (): void => {
    failure = undefined;
    showTail();
    showHits(false);
    text.focus({ preventScroll: true });
    if (match) readAll();
    else void more();
  };

  const note = origin(captions);
  mount(root, () => [
    el("div", { class: "bar" }, search, found, previous, following),
    note && el("p", { class: "note sm" }, note),
    text,
    picks && el("div", { class: "bot" }, host.canSendMessages && ask, canOpen && open),
  ]);
  grow();
  showHits(false);
  readAhead();
  return true;
}
