import assert from "node:assert/strict";
import test from "node:test";
import { clip, clock, day, shortCount } from "./format.ts";
import { marked, matcher } from "./highlight.ts";
import { pager } from "./pager.ts";
import { problem } from "./problem.ts";
import { createQueue } from "./queue.ts";
import { errorText, structuredOf } from "./result.ts";
import { statusLine } from "./status.ts";
import { fakeHost, page, settle } from "./testing.ts";
import { isYouTube, thumbnailUrl, watchUrl } from "./video.ts";

test("shortCount", () => {
  for (const [n, want] of [[0, "0"], [950, "950"], [88102, "88K"], [412380, "412K"], [999_499, "999K"], [999_999, "1M"], [1204911, "1.2M"]] as const) {
    assert.equal(shortCount(n), want);
  }
});

test("day never shifts with the time zone and rejects anything but a date", () => {
  assert.equal(day("2026-02-11"), "Feb 11, 2026");
  for (const bad of ["", "20260211", "2026-13-40", "yesterday"]) assert.equal(day(bad), undefined);
});

test("clip keeps one line, drops control and direction characters, and never splits a character", () => {
  assert.equal(clip(" a\n\n\tb\u202e c ", 20), "a b c");
  assert.equal(clip("🍞🍞🍞🍞", 3), "🍞🍞…");
});

test("clock", () => {
  assert.deepEqual([0, 9.9, 398, 3738, -4].map(clock), ["0:00", "0:09", "6:38", "1:02:18", "0:00"]);
});

test("structuredOf falls back to the JSON text item", () => {
  assert.deepEqual(structuredOf({ structuredContent: { a: 1 }, content: [] }), { a: 1 });
  assert.deepEqual(structuredOf({ content: [{ type: "text", text: '{"a":1}' }] }), { a: 1 });
  assert.equal(structuredOf({ content: [{ type: "text", text: "not json" }] }), undefined);
  assert.equal(errorText({ content: [] }), "The tool gave no reason.");
});

test("thumbnails come from YouTube's image host only, and only for a YouTube video", () => {
  assert.equal(thumbnailUrl({ id: "sampleSd001", url: "https://www.youtube.com/shorts/sampleSd001" }), "https://i.ytimg.com/vi/sampleSd001/mqdefault.jpg");
  for (const video of [
    { id: "sampleSd001", url: "https://videos.example.org/sampleSd001" },
    { id: "sampleSd001", url: "https://www.youtube.com.evil.example/watch?v=sampleSd001" },
    { id: "../../x/abc", url: "https://www.youtube.com/watch?v=x" },
    { id: "short", url: "https://www.youtube.com/watch?v=short" },
    { id: "sampleSd001", url: "nonsense" },
  ]) {
    assert.equal(thumbnailUrl(video), undefined, video.url);
    assert.equal(isYouTube(video), false);
  }
});

test("watchUrl opens web addresses only", () => {
  assert.equal(watchUrl({ id: "sampleSd001", url: "https://youtu.be/sampleSd001?si=x" }), "https://www.youtube.com/watch?v=sampleSd001");
  assert.equal(watchUrl({ id: "sampleSd001", url: "https://youtu.be/sampleSd001" }, 398.7), "https://www.youtube.com/watch?v=sampleSd001&t=398s");
  assert.equal(watchUrl({ id: "9", url: "https://videos.example.org/9" }, 398), "https://videos.example.org/9");
  assert.equal(watchUrl({ id: "9", url: "https://videos.example.org/9" }), "https://videos.example.org/9");
  assert.equal(watchUrl({ id: "9", url: "javascript:alert(1)" }), undefined);
});

test("the queue runs at most its size at once and drops jobs nobody wants any more", async () => {
  const run = createQueue(2);
  let running = 0;
  let most = 0;
  const started: number[] = [];
  const finish: (() => void)[] = [];
  const job = (n: number) => async () => {
    started.push(n);
    most = Math.max(most, ++running);
    await new Promise<void>((resolve) => finish.push(resolve));
    running -= 1;
    return n;
  };
  const results = [0, 1, 2, 3, 4].map((n) => run(job(n), () => n !== 3));
  await settle();
  assert.deepEqual(started, [0, 1]);
  while (finish.length) {
    finish.shift()?.();
    await settle();
  }
  assert.deepEqual(await Promise.all(results), [0, 1, 2, undefined, 4]);
  assert.equal(most, 2);
});

test("a failed job gives its slot back", async () => {
  const run = createQueue(1);
  await assert.rejects(run(() => Promise.reject(new Error("no")), () => true));
  assert.equal(await run(async () => "ok", () => true), "ok");
});

test("pager", () => {
  assert.deepEqual(pager(0, 4, 4), { back: undefined, next: undefined });
  assert.deepEqual(pager(0, 8, 4), { back: undefined, next: "Next 4" });
  assert.deepEqual(pager(1, 10, 4), { back: "First 4", next: "Next 2" });
  assert.deepEqual(pager(2, 10, 4), { back: "Previous 4", next: undefined });
});

// The left column is what the server says today (docs/CONTRACT.md §6).
test("a failure is told in one plain sentence", () => {
  const cases: [string, RegExp, boolean][] = [
    ["yt-dlp timed out after 25s (YTDLP_MCP_TIMEOUT); the site may be slow or blocking requests — retry later", /took too long/, true],
    ["server busy: all 4 yt-dlp slots (YTDLP_MCP_MAX_CONCURRENCY) stayed in use for 25s; retry shortly", /took too long/, true],
    ["MCP error -32001: Request timed out", /took too long/, true],
    ["the request was canceled before yt-dlp finished", /stopped before it finished/, true],
    ['video "nonexist123" is unavailable: This video is unavailable', /isn't available/, false],
    ["the video is unavailable: yt-dlp found no title", /isn't available/, false],
    ['video "x" is unavailable: Sign in to confirm you’re not a bot', /turning down requests/, true],
    ["yt-dlp failed: HTTP Error 429: Too Many Requests", /turning down requests/, true],
    ['no subtitles in language "en"; available manual: none; auto: none (call list_subtitles for names)', /no captions to read/, false],
    ['no manual subtitles in language "de"; available manual: en; auto: none (call list_subtitles for names)', /has captions, but not the ones asked for/, false],
    ['the en track is only available as "ttml", which this server cannot convert (supported: json3, vtt, srt)', /no captions to read/, false],
    ["yt-dlp printed 2 line(s), expected 3; the URL may not point at a single video", /isn't the address of a video/, false],
    ['host "example.com" is not allowed; allowed hosts: www.youtube.com', /isn't the address of a video/, false],
    ["query is 300 characters; the limit is 200", /words to search for/, false],
    ["yt-dlp failed: [youtube] x: nsig extraction failed", /^Nothing came back\.$/, true],
    ["yt-dlp output exceeded the 10-byte limit (YTDLP_MCP_MAX_OUTPUT_BYTES) and was stopped", /^Nothing came back\.$/, true],
  ];
  for (const [message, want, retry] of cases) {
    const found = problem(new Error(message), "Nothing came back.");
    assert.match(found.sentence, want, message);
    assert.equal(found.retry, retry, message);
    assert.doesNotMatch(found.sentence, /yt-dlp|YTDLP|slot|URL|list_/, message);
  }
});

test("a message goes out once, and a refused one can be sent again", async () => {
  const root = page();
  let refuse = true;
  const host = fakeHost({ sendMessage: async () => { if (refuse) throw new Error("no"); } });
  const status = statusLine(host);
  const draw = (key: string): HTMLButtonElement => {
    const button = status.ask(key, "Ask about it", () => key);
    root.replaceChildren(button, status.under(key));
    return button;
  };
  const first = draw("a");
  first.click();
  assert.equal(first.disabled, true);
  await settle();
  assert.equal(first.disabled, false);
  assert.match(root.textContent ?? "", /The chat didn't take the message\. Try again\./);
  refuse = false;
  first.click();
  // Drawn again while it is on its way: the new button must learn the outcome too.
  const second = draw("a");
  await settle();
  assert.match(root.textContent ?? "", /Sent to the chat\./);
  assert.equal(second.disabled, true);
  second.click();
  assert.deepEqual(host.messages, ["a", "a"]);
  assert.equal(draw("b").disabled, false);
  assert.doesNotMatch(root.textContent ?? "", /Sent/);
  assert.equal(draw("a").disabled, true);
});

test("a phrase is found whatever its case, spacing and apostrophes, and never read as a pattern", () => {
  page();
  const parts = (text: string, phrase: string) => marked(text, matcher(phrase)).map((part) => (part instanceof HTMLElement ? `[${part.textContent}]` : part)).join("");
  assert.equal(parts("The Limit  screw. limit screws", " limit screw "), "The [Limit  screw]. [limit screw]s");
  assert.equal(parts("Don’t. don't", "DON'T"), "[Don’t]. [don't]");
  assert.equal(parts("a.b axb (c++) <b>", "a.b"), "[a.b] axb (c++) <b>");
  assert.equal(parts("a.b axb (c++) <b>", "(c++)"), "a.b axb [(c++)] <b>");
  assert.equal(parts("x-y and/or", "x-y"), "[x-y] and/or");
  assert.equal(matcher(" a "), undefined);
});

test("with wordStart a match inside a word is none, as on the server", () => {
  const all = (text: string, phrase: string): string[] => [...text.matchAll(matcher(phrase, true)!)].map(([found]) => found);
  assert.deepEqual(all("changer, Hanger hangers éhanger 9hanger -hanger", "hanger"), ["Hanger", "hanger", "hanger"]);
  // No spaces between words, and a phrase that starts with a sign.
  assert.deepEqual(all("我喜欢面包", "面包"), ["面包"]);
  assert.deepEqual(all("gcc++ x", "++"), ["++"]);
});
