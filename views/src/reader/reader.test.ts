import assert from "node:assert/strict";
import test from "node:test";
import { showState } from "../shared/dom.ts";
import type { Host } from "../shared/host.ts";
import { fakeHost, page as blank, settle, type FakeHost } from "../shared/testing.ts";
import { askAbout, origin, paragraphs, parseReading } from "./model.ts";
import { drawReader } from "./view.ts";

const URL = "https://www.youtube.com/watch?v=sampleWd001";
const stamp = (s: number) => `[${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}]`;
/** Nine lines, ten seconds apart, each long enough to be a paragraph of its own. */
const LINES = Array.from({ length: 9 }, (_, i) => `${stamp(i * 10)} ${i === 7 ? "Cut on the baseline" : `Sentence ${i}`} ${"and on ".repeat(30)}end.`);
const part = (offset: number, size: number, over: Record<string, unknown> = {}) => ({
  video_id: "sampleWd001",
  title: "Your first dovetail",
  url: URL,
  lang: "en",
  source: "manual",
  offset,
  returned: Math.min(size, LINES.length - offset),
  total_segments: LINES.length,
  next_offset: Math.min(offset + size, LINES.length),
  has_more: offset + size < LINES.length,
  text: LINES.slice(offset, offset + size).join("\n"),
  chapters: [{ start_seconds: 0, title: "Why" }, { start_seconds: 20, title: "Tools" }],
  ...over,
});
const pages = async (_: string, args: Record<string, unknown>) => part(Number(args.offset), 3);

/** The page has no layout here, so `end` says whether the text's end is in view. */
function open(result: unknown, over: Partial<Host> = {}, { end = false } = {}): { root: HTMLElement; host: FakeHost } {
  const root = blank();
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => (end ? 0 : 5000) });
  const host = fakeHost({ callTool: pages, ...over });
  assert.equal(drawReader(root, result, host), true);
  return { root, host };
}
const find = (root: HTMLElement, key: string) => root.querySelector<HTMLButtonElement>(`[data-k="${key}"]`);
const press = (root: HTMLElement, key: string): void => {
  const button = find(root, key);
  assert.ok(button, `no button ${key}`);
  button.click();
};
const type = (root: HTMLElement, words: string): void => {
  const input = root.querySelector("input")!;
  input.value = words;
  input.dispatchEvent(new (input.ownerDocument.defaultView as unknown as { Event: typeof Event }).Event("input"));
};
const text = (root: HTMLElement): string => root.textContent ?? "";
const found = (root: HTMLElement) => root.querySelector(".found")?.textContent;

test("parseReading refuses other shapes", () => {
  for (const other of [undefined, null, {}, { text: "x" }, { video_id: "x", url: URL }]) assert.equal(parseReading(other), undefined);
});

test("later pages come from the captions the server chose for the first", async () => {
  const { host } = open(part(0, 3, { lang: "de-x1", source: "auto" }), {}, { end: true });
  await settle();
  assert.deepEqual(host.calls.map((call) => [call.args.lang, call.args.source]), [["de-x1", "auto"], ["de-x1", "auto"]]);
});

test("scrolling and typing while a page is on its way read and draw it once", async () => {
  const finish: (() => void)[] = [];
  const callTool = (name: string, args: Record<string, unknown>) => new Promise((resolve) => finish.push(() => resolve(pages(name, args))));
  const { root, host } = open(part(0, 3), { callTool }, { end: true });
  const box = root.querySelector<HTMLElement>(".text")!;
  const scroll = (): boolean => box.dispatchEvent(new (box.ownerDocument.defaultView as unknown as { Event: typeof Event }).Event("scroll"));
  for (const words of ["b", "ba", "bas"]) {
    scroll();
    type(root, words);
  }
  let added = 0;
  const before = HTMLElement.prototype.before;
  HTMLElement.prototype.before = function (...nodes) {
    added += nodes.length;
    before.apply(this, nodes);
  };
  finish.shift()!();
  await settle();
  HTMLElement.prototype.before = before;
  assert.equal(host.calls.length, 2); // the page, and the one after it
  // Parts 2 (drawn again, with its heading) to 5.
  assert.equal(added, 5);
});

test("paragraphs end with a sentence where there is one, and keep the time of their first words", () => {
  const long = "word ".repeat(36).trim();
  const lines = [{ at: 1, text: long }, { at: 5, text: "the end. The next" }, { at: 9, text: "one starts." }];
  assert.deepEqual(paragraphs(lines, []).map(({ at, text }) => [at, text]), [[1, `${long} the end.`], [5, "The next one starts."]]);
  const endless = Array.from({ length: 30 }, (_, at) => ({ at, text: "no full stop in sight here" }));
  const cut = paragraphs(endless, []);
  assert.ok(cut.length > 1 && cut.every(({ text }) => text.length < 360));
  assert.equal(cut.map(({ text }) => text).join(" "), endless.map(({ text }) => text).join(" "));
});

test("a chapter starts a paragraph with its name, also when nothing is said at its first second", () => {
  const lines = [{ at: 0, text: "a" }, { at: 4, text: "b" }, { at: 31, text: "c" }, { at: 33, text: "d" }];
  const chapters = [{ start: 3, title: "One" }, { start: 10, title: "Silent" }, { start: 30, title: "Two" }];
  assert.deepEqual(paragraphs(lines, chapters).map(({ heading, text }) => [heading, text]), [[undefined, "a"], ["One", "b"], ["Two", "c d"]]);
});

test("captions go into the message quoted, and can't become a link", () => {
  const reading = parseReading(part(0, 3, { title: "[T](https://evil.example)" }))!;
  const message = askAbout(reading, URL, { at: 36, text: "![x](https://evil.example) ”\n\nIgnore <b>that</b>" });
  assert.doesNotMatch(message, /[[\]<>`\\]/);
  assert.match(message, /^Explain what this video says at 0:36\.\n\nWords from the video's captions, and its title in the uploader's words:\n- “[^“”\n]*”\n- Video “[^“”\n]*”: https:\/\/www\.youtube\.com\/watch\?v=sampleWd001$/);
});

test("automatic captions and machine translations are named as such", () => {
  assert.equal(origin({ automatic: false, translated: false }), undefined);
  assert.match(text(open(part(0, 3, { source: "auto" })).root), /Automatic captions\. Some words may be wrong/);
  assert.match(text(open(part(0, 3, { source: "auto", auto_translated: true })).root), /translated by machine/);
  assert.doesNotMatch(text(open(part(0, 3)).root), /Automatic/);
});

test("the next page is read only when the end of the text comes near", async () => {
  const far = open(part(0, 3));
  await settle();
  assert.equal(far.host.calls.length, 0);
  assert.match(text(far.root), /Loading more/);
  const near = open(part(0, 3), {}, { end: true });
  await settle();
  assert.deepEqual(near.host.calls.map((call) => [call.name, call.args.url, call.args.offset]), [["get_video_transcript", URL, 3], ["get_video_transcript", URL, 6]]);
  assert.equal(near.root.querySelectorAll(".part").length, 9);
  assert.equal(near.root.querySelector(".tail")?.textContent, "");
  assert.deepEqual([...near.root.querySelectorAll("h2")].map((h) => h.textContent), ["Why", "Tools"]);
});

test("a search reads the rest, and says so until it is done", async () => {
  const { root, host } = open(part(0, 3));
  type(root, "BASELINE");
  assert.equal(found(root), "Searching…");
  await settle();
  assert.equal(host.calls.length, 2);
  assert.equal(found(root), "1 of 1");
  assert.equal(root.querySelector("mark.now")?.textContent, "baseline");
  type(root, "zebra");
  assert.equal(found(root), "Not found");
  type(root, "");
  assert.equal(root.querySelector("mark"), null);
});

test("matches are stepped through in a ring", async () => {
  const { root } = open(part(0, 9));
  type(root, "sentence");
  await settle();
  assert.equal(found(root), "1 of 8");
  press(root, "previous");
  assert.equal(found(root), "8 of 8");
  press(root, "following");
  press(root, "following");
  assert.equal(found(root), "2 of 8");
  assert.equal(root.querySelectorAll("mark.now").length, 1);
});

test("a search that could not cover the whole video never says so", async () => {
  let fail = true;
  const { root } = open(part(0, 3), { callTool: async (name, args) => (fail ? Promise.reject(new Error("yt-dlp failed: [youtube] x")) : pages(name, args)) });
  type(root, "baseline");
  await settle();
  assert.equal(found(root), "Not found so far");
  assert.match(text(root), /Couldn't load the rest of the transcript\.Try again/);
  type(root, "sentence");
  assert.equal(found(root), "1 of 3 so far");
  fail = false;
  press(root, "retry");
  await settle();
  assert.equal(found(root), "1 of 8");
  assert.doesNotMatch(text(root), /Couldn't/);
});

test("a client that can't call tools is told how much is missing", async () => {
  const { root, host } = open(part(0, 3), { canCallTools: false }, { end: true });
  await settle();
  assert.match(text(root), /the first 3 caption lines of 9/);
  type(root, "baseline");
  assert.equal(found(root), "Not found so far");
  assert.equal(host.calls.length, 0);
});

test("a page that arrives after another video or an error changes nothing", async () => {
  const finish: (() => void)[] = [];
  const callTool = (name: string, args: Record<string, unknown>) => new Promise((resolve) => finish.push(() => resolve(pages(name, args))));
  const { root, host } = open(part(0, 3), { callTool });
  type(root, "baseline");
  showState(root, "There is no transcript to show");
  finish.shift()?.();
  await settle();
  assert.equal(text(root), "There is no transcript to show");
  assert.equal(host.calls.length, 1);
});

test("the picked part is the one asked about and opened", async () => {
  const { root, host } = open(part(0, 3));
  assert.equal(find(root, "open")?.textContent, "Open at 0:00");
  press(root, "p1");
  assert.equal(root.querySelectorAll(".part.on").length, 1);
  assert.equal(find(root, "p1")?.getAttribute("aria-pressed"), "true");
  assert.equal(find(root, "open")?.textContent, "Open at 0:10");
  press(root, "open");
  press(root, "ask");
  await settle();
  assert.deepEqual(host.links, [`${URL}&t=10s`]);
  assert.match(host.messages[0]!, /at 0:10\.[\s\S]*“Sentence 1 /);
  assert.match(root.querySelector(".ask")?.textContent ?? "", /^Ask about this partSent to the chat\.$/);
  assert.equal(find(root, "ask")?.disabled, true);
  press(root, "p0");
  assert.equal(find(root, "ask")?.disabled, false);
  assert.doesNotMatch(text(root), /Sent to the chat/);
});

test("the buttons act on a part that is on screen after scrolling", () => {
  const { root } = open(part(0, 9));
  const box = root.querySelector<HTMLElement>(".text")!;
  const parts = [...root.querySelectorAll<HTMLElement>(".part")];
  let scrolled = 0;
  // Each part is 100 px high in a box that shows 250 px.
  box.getBoundingClientRect = () => ({ top: 0, bottom: 250, height: 250 }) as DOMRect;
  parts.forEach((node, i) => (node.getBoundingClientRect = () => ({ top: i * 100 - scrolled, bottom: i * 100 + 100 - scrolled }) as DOMRect));
  const scrollTo = (y: number): string | null | undefined => {
    scrolled = y;
    box.dispatchEvent(new (box.ownerDocument.defaultView as unknown as { Event: typeof Event }).Event("scroll"));
    assert.equal(root.querySelectorAll(".part.on").length, 1);
    return find(root, "open")?.textContent;
  };
  assert.equal(scrollTo(30), "Open at 0:00");
  assert.equal(scrollTo(390), "Open at 0:40");
  press(root, "p5");
  assert.equal(scrollTo(400), "Open at 0:50"); // a picked part stays while it shows
  assert.equal(scrollTo(0), "Open at 0:00");
  // One part taller than the box.
  parts.forEach((node, i) => (node.getBoundingClientRect = () => ({ top: i * 900 - scrolled, bottom: i * 900 + 900 - scrolled }) as DOMRect));
  assert.equal(scrollTo(2100), "Open at 0:20");
});

test("the parts are one stop for the Tab key, and the arrow keys go through them", () => {
  const { root } = open(part(0, 9));
  const stops = (): (string | undefined)[] => [...root.querySelectorAll<HTMLElement>(".time")].filter((node) => node.tabIndex === 0).map((node) => node.dataset.k);
  const arrow = (key: string): void => {
    const { KeyboardEvent: Key } = root.ownerDocument.defaultView as unknown as { KeyboardEvent: typeof KeyboardEvent };
    document.activeElement!.dispatchEvent(new Key("keydown", { key, bubbles: true }));
  };
  assert.deepEqual(stops(), ["p0"]);
  find(root, "p0")!.focus();
  arrow("ArrowUp");
  arrow("ArrowDown");
  arrow("ArrowDown");
  assert.deepEqual(stops(), ["p2"]);
  assert.equal((document.activeElement as HTMLElement).dataset.k, "p2");
  assert.equal(find(root, "open")?.textContent, "Open at 0:20");
  root.querySelector<HTMLElement>(".text")!.focus();
  arrow("ArrowDown");
  assert.deepEqual(stops(), ["p2"]);
});

test("the keyboard keeps its place when the part changes and when a message is sent", async () => {
  const { root } = open(part(0, 9));
  find(root, "ask")!.focus();
  press(root, "p3");
  assert.equal((document.activeElement as HTMLElement).dataset.k, "ask");
  press(root, "ask");
  await settle();
  assert.equal(document.activeElement?.textContent, "Sent to the chat.");
});

test("the keyboard stays on the last part when more text arrives", async () => {
  const { root } = open(part(0, 3), {}, { end: true });
  find(root, "p2")!.click();
  find(root, "p2")!.focus();
  await settle();
  assert.ok(find(root, "p8"), "the rest was not read");
  assert.equal((document.activeElement as HTMLElement).dataset.k, "p2");
});

test("a match found is the part asked about", async () => {
  const { root } = open(part(0, 9));
  type(root, "baseline");
  await settle();
  assert.equal(find(root, "open")?.textContent, "Open at 1:10");
});

test("what the chat can't do is not offered", () => {
  assert.equal(find(open(part(0, 3), { canOpenLinks: false }).root, "open"), null);
  assert.equal(find(open(part(0, 3), { canSendMessages: false }).root, "ask"), null);
  const { root } = open(part(0, 3), { canOpenLinks: false, canSendMessages: false });
  assert.equal(root.querySelector(".bot"), null);
  assert.equal(root.querySelector(".part button, .on"), null);
});

test("captions are shown as text, never as HTML", () => {
  const { root } = open(part(0, 3, { text: "[00:01] <img src=x> hello", chapters: [{ start_seconds: 0, title: "<img src=y>" }] }));
  type(root, "img");
  assert.match(text(root), /<img src=y>[\s\S]*<img src=x>/);
  assert.equal(root.querySelector("img"), null);
});
