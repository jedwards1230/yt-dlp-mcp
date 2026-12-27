import assert from "node:assert/strict";
import test from "node:test";
import { fakeHost, settle } from "./testing.ts";
import { parsePage, transcript } from "./transcript.ts";

const page = (offset: number, next: number, total: number, text: string, over: object = {}) => ({
  offset, next_offset: next, total_segments: total, has_more: next < total, source: "manual", text, ...over,
});

test("parsePage reads times with and without hours and skips lines without one", () => {
  const parsed = parsePage(page(0, 3, 3, "[00:07] one [10:00] in\n[01:02:03] two\nno time\n[00:09] "));
  assert.deepEqual(parsed?.lines, [{ at: 7, text: "one [10:00] in" }, { at: 3723, text: "two" }]);
  assert.equal(parsed?.next, undefined);
  for (const other of [undefined, "x", {}, { text: 4 }]) assert.equal(parsePage(other), undefined);
});

test("pages are read one after the other, once each", async () => {
  const host = fakeHost({ callTool: async (_, args) => (args.offset === 0 ? page(0, 1, 2, "[00:01] a", { source: "auto", auto_translated: true }) : page(1, 2, 2, "[00:02] b")) });
  const captions = transcript(host, { url: "u", lang: "de" });
  await Promise.all([captions.more(), captions.more()]);
  assert.deepEqual([captions.lines.length, captions.complete, captions.total, captions.automatic, captions.translated], [1, false, 2, true, true]);
  await captions.more();
  await captions.more();
  assert.deepEqual(captions.lines.map((line) => line.text), ["a", "b"]);
  assert.equal(captions.complete, true);
  assert.deepEqual(host.calls.map((call) => call.args), [0, 1].map((offset) => ({ url: "u", lang: "de", timestamps: true, offset, limit: 2000 })));
});

test("a first page that is already here is not read again", async () => {
  const host = fakeHost({ callTool: async () => page(1, 2, 2, "[00:02] b") });
  const captions = transcript(host, { url: "u" }, parsePage(page(0, 1, 2, "[00:01] a")));
  await captions.more();
  assert.deepEqual(captions.lines.map((line) => line.text), ["a", "b"]);
  assert.equal(host.calls[0]?.args.offset, 1);
});

test("a page that does not move on ends the reading", async () => {
  const host = fakeHost({ callTool: async () => page(0, 0, 9, "[00:01] a") });
  const captions = transcript(host, { url: "u" });
  await captions.more();
  assert.equal(captions.complete, true);
});

test("a failed page can be read again", async () => {
  let fail = true;
  const host = fakeHost({ callTool: async () => (fail ? Promise.reject(new Error("busy")) : page(0, 1, 1, "[00:01] a")) });
  const captions = transcript(host, { url: "u" });
  await assert.rejects(captions.more(), /busy/);
  await settle();
  fail = false;
  await captions.more();
  assert.equal(captions.lines.length, 1);
});
