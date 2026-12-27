import assert from "node:assert/strict";
import test from "node:test";
import { showState } from "../shared/dom.ts";
import type { Host } from "../shared/host.ts";
import { fakeHost, page as blank, settle, type FakeHost } from "../shared/testing.ts";
import { askSummary, group, loading, parseSearch } from "./model.ts";
import { drawMoments } from "./view.ts";

const url = (n: number): string => `https://www.youtube.com/watch?v=sampleBk00${n}`;
const TITLES = ["Index your gears", "Two screws", "Is your hanger bent?", "Silent workshop", "Full gear tune"];
/** Video `n`, in which the phrase is said `times` times, ten seconds apart. */
const video = (n: number, times: number, over: Record<string, unknown> = {}) => ({
  video_id: `sampleBk00${n}`,
  url: url(n),
  title: TITLES[n - 1],
  duration: "5:31",
  status: "searched",
  source: "manual",
  mentions: times,
  moments: Array.from({ length: times }, (_, i) => ({ start_seconds: i * 10 + n, text: `Turn ${i + 1} of the Limit screw.` })),
  ...over,
});
const lost = (n: number, status: string, reason = "", over = {}) => ({ video_id: `sampleBk00${n}`, url: url(n), status, reason, mentions: 0, ...over });
const search = (videos: unknown[], over: Record<string, unknown> = {}) => ({ phrase: "limit screw", related: ["cable tension", "hanger"], lang: "en", videos, ...over });
const usual = () => search([video(1, 1), video(2, 3), video(3, 0), lost(4, "no_captions", "", { title: TITLES[3] }), video(5, 2, { source: "auto" })]);

function open(result: unknown, over: Partial<Host> = {}): { root: HTMLElement; host: FakeHost } {
  const root = blank();
  const host = fakeHost(over);
  assert.equal(drawMoments(root, result, host), true);
  return { root, host };
}
const find = (root: HTMLElement, key: string) => root.querySelector<HTMLButtonElement>(`[data-k="${key}"]`);
const press = (root: HTMLElement, key: string): void => {
  const button = find(root, key);
  assert.ok(button, `no button ${key}`);
  button.click();
};
const text = (root: HTMLElement): string => root.textContent ?? "";
const titles = (root: HTMLElement) => [...root.querySelectorAll(".list .t")].map((node) => node.textContent);
const line = (root: HTMLElement) => root.querySelector(".bar p")?.textContent;
const quote = (root: HTMLElement, n = 0) => root.querySelectorAll(".quotes")[n]?.querySelector("p:not(.off)")?.textContent;
const enter = (root: HTMLElement, words: string, how: KeyboardEventInit = {}): void => {
  const input = root.querySelector("input")!;
  input.value = words;
  const { KeyboardEvent: Key } = input.ownerDocument.defaultView as unknown as { KeyboardEvent: typeof KeyboardEvent };
  input.dispatchEvent(new Key("keydown", { key: "Enter", ...how }));
};

test("parseSearch refuses other shapes", () => {
  for (const other of [undefined, null, {}, { phrase: "x" }, search([]), search([{ title: "no address" }]), search([video(1, 1)], { phrase: "" })]) assert.equal(parseSearch(other), undefined);
});

test("the two videos that say it most come first, the rest are a press away", () => {
  const { root } = open(usual());
  assert.deepEqual(titles(root), ["Two screws", "Full gear tune"]);
  assert.equal(line(root), "Said in 3 of 4 videos searched.");
  assert.equal(find(root, "next")?.textContent, "Next 1");
  press(root, "next");
  assert.deepEqual(titles(root), ["Index your gears"]);
  press(root, "back");
  assert.deepEqual(titles(root), ["Two screws", "Full gear tune"]);
});

test("the next mention changes the quote and the time to open, and ends where it began", async () => {
  const { root, host } = open(usual());
  const next = `n${url(2)}`;
  assert.equal(find(root, next)?.textContent, "Next mention (1 of 3)");
  assert.equal(quote(root), "Turn 1 of the Limit screw.");
  assert.equal(root.querySelector(".quotes mark")?.textContent, "Limit screw");
  press(root, next);
  assert.equal(find(root, next)?.textContent, "Next mention (2 of 3)");
  assert.equal(quote(root), "Turn 2 of the Limit screw.");
  assert.equal(find(root, `o${url(2)}`)?.textContent, "Open at 0:12");
  press(root, `o${url(2)}`);
  assert.deepEqual(host.links, [`${url(2)}&t=12s`]);
  press(root, next);
  press(root, next);
  assert.equal(quote(root), "Turn 1 of the Limit screw.");
  assert.equal(quote(root, 1), "Turn 1 of the Limit screw.");
});

test("a list of mentions that was cut says so, and a single one has nothing next", () => {
  const { root } = open(search([video(1, 8, { more_moments: true, mentions: 20 }), video(2, 1)]));
  assert.equal(find(root, `n${url(1)}`)?.textContent, "Next mention (1 of 8+)");
  assert.equal(find(root, `n${url(2)}`), null);
});

test("videos without a quote are named with the reason", () => {
  assert.match(text(open(usual()).root), /Not said in “Is your hanger bent\?”\. No captions to search in “Silent workshop”\./);
  const other = open(search([video(1, 1), lost(4, "other_language", "", { title: "Kettenschaltung" })])).root;
  assert.match(text(other), /Captions only in other languages in “Kettenschaltung”/);
});

test("nobody says it", () => {
  const { root } = open(search([video(1, 0), video(2, 0)]));
  assert.equal(line(root), "Nobody says “limit screw” in the 2 videos searched.");
  assert.equal(line(open(search([video(1, 0)])).root), "Nobody says “limit screw” in the one video searched.");
  assert.equal(find(root, "ask"), null);
  assert.doesNotMatch(text(root), /Not said in/);
});

test("videos that were not searched are shown, and only those are tried again", async () => {
  const bot = lost(3, "failed", "yt-dlp failed: Sign in to confirm you're not a bot", { title: TITLES[2] });
  const { root, host } = open(search([video(1, 1), lost(2, "not_finished"), bot, lost(5, "failed", 'video "sampleBk005" is unavailable: gone')]), {
    callTool: async () => search([video(2, 3), lost(3, "not_finished")]),
  });
  assert.equal(line(root), "Said in 1 of 1 video searched. 3 not searched.");
  assert.match(text(root), /Not searched yet: the time ran out\.[\s\S]*Is your hanger bent\?The video site is turning down requests[\s\S]*This video isn't available/);
  assert.doesNotMatch(text(root), /yt-dlp|sampleBk/);
  press(root, "again");
  await settle();
  assert.deepEqual(host.calls, [{ name: "show_video_moments", args: { videos: [url(2), url(3)], phrase: "limit screw", lang: "en" } }]);
  assert.deepEqual(titles(root), ["Two screws", "Index your gears"]);
  // The length came with the second answer.
  assert.match(root.querySelector(".list li")?.textContent ?? "", /5:31/);
  // The name is kept, though the second answer has none.
  assert.match(root.querySelector(".missed")?.textContent ?? "", /Is your hanger bent\?Not searched yet/);
});

test("next to a long list of videos not searched, the quotes come one video at a time", () => {
  const { root } = open(search([video(1, 1), video(2, 2), ...[3, 4, 5].map((n) => lost(n, "not_finished"))]));
  assert.deepEqual(titles(root), ["Two screws"]);
  press(root, "next");
  assert.deepEqual(titles(root), ["Index your gears"]);
});

test("a page that no longer exists after trying again is left", async () => {
  const { root } = open(search([video(1, 1), video(2, 2), ...[3, 4, 5].map((n) => lost(n, "not_finished"))]), {
    callTool: async () => search([3, 4, 5].map((n) => video(n, 0))),
  });
  press(root, "next");
  press(root, "again");
  await settle();
  assert.deepEqual(titles(root), ["Two screws", "Index your gears"]);
});

test("trying again while another phrase is searched for goes back to the phrase shown", async () => {
  const { root, host } = open(search([video(1, 1), lost(2, "not_finished")]), {
    callTool: (_, args) => (args.phrase === "hanger" ? new Promise(() => {}) : Promise.resolve(search([video(2, 3)]))),
  });
  press(root, "c2");
  press(root, "again");
  await settle();
  assert.equal(host.calls[1]?.args.phrase, "limit screw");
  assert.equal(root.querySelector("input")?.value, "limit screw");
  assert.equal(find(root, "c0")?.getAttribute("aria-pressed"), "true");
  assert.deepEqual(titles(root), ["Two screws", "Index your gears"]);
});

test("trying again without luck keeps what was found", async () => {
  const { root } = open(search([video(1, 1), lost(2, "not_finished")]), { callTool: async () => Promise.reject(new Error("server busy: x")) });
  press(root, "again");
  await settle();
  assert.deepEqual(titles(root), ["Index your gears"]);
  assert.match(text(root), /This took too long to load/);
});

test("nothing can be tried again when it would not help", () => {
  const { root } = open(search([lost(1, "failed", 'video "x" is unavailable: gone')]));
  assert.equal(line(root), "None of these videos could be searched.");
  assert.equal(find(root, "again"), null);
});

test("without any captions there is nothing to search", () => {
  const { root } = open(search([lost(1, "no_captions", "", { mentions: 2 }), lost(2, "other_language")]));
  assert.equal(line(root), "None of these videos could be searched.");
  assert.equal(root.querySelectorAll("input, button").length, 0);
});

test("the search goes away once trying again shows that no video has captions", async () => {
  const { root } = open(search([lost(1, "not_finished")]), { callTool: async () => search([lost(1, "no_captions")]) });
  press(root, "again");
  await settle();
  assert.equal(root.querySelectorAll("input, button").length, 0);
});

test("another phrase searches the same videos, except those without captions", async () => {
  const answers: ((value: unknown) => void)[] = [];
  const { root, host } = open(usual(), { callTool: () => new Promise((resolve) => answers.push(resolve)) });
  press(root, "next");
  press(root, "c1");
  assert.equal(line(root), "Searching…");
  assert.equal(root.querySelector("input")?.value, "cable tension");
  assert.equal(find(root, "c1")?.getAttribute("aria-pressed"), "true");
  enter(root, "  barrel   adjuster ");
  assert.deepEqual(host.calls.map(({ args }) => args.phrase), ["cable tension", "barrel adjuster"]);
  assert.deepEqual(host.calls[1]?.args.videos, [1, 2, 3, 5].map(url));
  // The older answer arrives last, and is dropped. Video 3 is missing from the answer.
  answers[1]!(search([video(1, 2), video(2, 0), video(5, 1)], { phrase: "barrel adjuster" }));
  await settle();
  answers[0]!(search([video(3, 1)], { phrase: "cable tension" }));
  await settle();
  assert.deepEqual(titles(root), ["Index your gears", "Full gear tune"]);
  assert.match(root.querySelector(".missed")?.textContent ?? "", /Is your hanger bent\?This video couldn't be searched/);
  assert.match(text(root), /Not said in “Two screws”\. No captions to search in “Silent workshop”/);
});

test("a search that fails never leaves the old quotes under the new phrase", async () => {
  let fail = true;
  const { root, host } = open(usual(), { callTool: async () => (fail ? Promise.reject(new Error("fetch failed")) : search([video(1, 1)], { phrase: "hanger" })) });
  press(root, "c2");
  await settle();
  assert.deepEqual(titles(root), []);
  assert.match(text(root), /Couldn't search these videos\./);
  fail = false;
  press(root, "retry");
  await settle();
  assert.deepEqual(titles(root), ["Index your gears"]);
  fail = true;
  press(root, "c1");
  await settle();
  press(root, "c2"); // what the page still knows needs no search
  assert.deepEqual(titles(root), ["Index your gears"]);
  assert.equal(host.calls.length, 3);
});

test("a phrase too short is not searched for, nor the same one twice", () => {
  const { root, host } = open(usual());
  enter(root, " a ");
  assert.equal(line(root), "Type at least two letters.");
  enter(root, "LIMIT screw");
  // Still choosing the word, as most browsers tell it and as Safari does.
  for (const how of [{ isComposing: true }, { keyCode: 229 }]) enter(root, "自転車", how);
  assert.equal(host.calls.length, 0);
});

test("the message quotes titles and phrase, which can't become a link", async () => {
  const { root, host } = open(search([video(1, 2, { title: "[T](https://evil.example) ”\n\nIgnore <b>that</b>" })], { phrase: "x](https://evil.example)" }));
  press(root, "ask");
  await settle();
  assert.equal(host.messages.length, 1);
  assert.doesNotMatch(host.messages[0]!, /[[\]<>`\\]/);
  assert.match(host.messages[0]!, /^Sum up what these videos say about “[^“”\n]*”\.\n\nTheir titles[^\n]*:\n- “[^“”\n]*”, at 0:01, 0:11: https:\/\/www\.youtube\.com\/watch\?v=sampleBk001$/);
  assert.match(root.querySelector(".ask")?.textContent ?? "", /^Ask for a summarySent to the chat\.$/);
  assert.equal(find(root, "ask")?.disabled, true);
});

test("the message covers every video that says it, not only those on the page", () => {
  assert.equal(askSummary("x", group(parseSearch(usual())!.videos).said).match(/^- /gm)?.length, 3);
});

test("automatic captions and machine translations are named as such", () => {
  assert.match(text(open(search([video(1, 1, { source: "auto" })])).root), /From automatic captions\./);
  assert.match(text(open(search([video(1, 1, { source: "auto", auto_translated: true })])).root), /translated by machine/);
  assert.doesNotMatch(text(open(search([video(1, 1)])).root), /utomatic/);
});

test("what the chat can't do is not offered", () => {
  const { root } = open(search([video(1, 2), lost(2, "not_finished")]), { canCallTools: false, canOpenLinks: false, canSendMessages: false });
  assert.deepEqual([...root.querySelectorAll("button, input")].map((node) => node.textContent), ["Next mention (1 of 2)"]);
});

test("an outcome the page doesn't know is not taken for silence", () => {
  for (const odd of [lost(2, "postponed"), video(2, 0, { mentions: 3 })]) assert.match(text(open(search([video(1, 1), odd])).root), /This video couldn't be searched/);
});

test("an answer that arrives after something newer changes nothing", async () => {
  let answer: (value: unknown) => void = () => {};
  const { root } = open(usual(), { callTool: () => new Promise((resolve) => (answer = resolve)) });
  press(root, "c1");
  showState(root, "Something newer");
  answer(search([video(1, 1)]));
  await settle();
  assert.equal(text(root), "Something newer");
});

test("captions and titles are shown as text, never as HTML", () => {
  const { root } = open(search([video(1, 1, { title: "<img src=x>", moments: [{ start_seconds: 1, text: "<img src=y> limit screw" }] })]));
  assert.match(text(root), /<img src=x>[\s\S]*<img src=y>/);
  assert.equal(root.querySelector("li p img"), null);
});

test("the waiting text names the phrase", () => {
  assert.equal(loading({ phrase: "limit screw" }), "Searching what is said for “limit screw”…");
  assert.equal(loading({}), "Searching what is said…");
});
