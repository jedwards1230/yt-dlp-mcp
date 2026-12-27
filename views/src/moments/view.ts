/** @file Draws where several videos talk about something: quotes to read, play and ask about. */

import { el, mount, type Child } from "../shared/dom.ts";
import { clip, clock } from "../shared/format.ts";
import { marked, matcher } from "../shared/highlight.ts";
import type { Host } from "../shared/host.ts";
import { pager } from "../shared/pager.ts";
import { problem, type Problem } from "../shared/problem.ts";
import { statusLine } from "../shared/status.ts";
import { thumbnail } from "../shared/thumbnail.ts";
import { isYouTube, watchUrl } from "../shared/video.ts";
import { askSummary, group, merge, nextLabel, notes, origin, outcome, pageSize, parseSearch, PHRASE_MAX, PHRASE_MIN, searchable, whyMissed, type Video } from "./model.ts";

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Returns false when `result` is not a search of videos. */
export function drawMoments(root: HTMLElement, result: unknown, host: Host): boolean {
  const first = parseSearch(result);
  if (!first) return false;

  /** What the results on the page are about, and what is asked for now: they differ while a search runs. */
  let { phrase, videos } = first;
  let wanted = phrase;
  let page = 0;
  /** The moment shown of each video, by its address. */
  let shown = new Map<string, number>();
  let searching = false;
  let failure: Problem | undefined;
  /** Counts the searches, so that an answer to an older one is dropped. */
  let latest = 0;
  const phrases = [first.phrase, ...first.related].filter((words, i, all) => all.findIndex((other) => same(other, words)) === i);
  const pictures = new Map<string, HTMLElement>();
  const status = statusLine(host);
  // Kept while the rest is drawn again: a live region is read out when its text changes.
  const line = el("p", { class: "sm muted", role: "status" });

  const search = async (asked: readonly Video[]): Promise<void> => {
    const turn = ++latest;
    [searching, failure] = [true, undefined];
    draw();
    try {
      const answer = parseSearch(await host.callTool("show_video_moments", { videos: asked.map(({ url }) => url), phrase: wanted, lang: first.lang }));
      if (turn !== latest) return;
      if (!answer) throw new Error("The answer came back in a form this page can't read.");
      videos = merge(videos, asked, answer.videos);
      if (phrase !== wanted) [phrase, page, shown] = [wanted, 0, new Map()];
    } catch (err) {
      if (turn !== latest) return;
      // What was found in the other videos still holds when only the rest was asked for again.
      if (phrase === wanted) videos = merge(videos, asked, asked.map((video) => ({ ...video, status: "failed", reason: err instanceof Error ? err.message : "" })));
      else failure = problem(err, "Couldn't search these videos.");
    }
    searching = false;
    draw();
  };

  const searchFor = (words: string): void => {
    input.value = words;
    if (same(words, wanted) && !failure) return;
    wanted = same(words, phrase) ? phrase : words;
    if (wanted !== phrase) return void search(videos.filter(searchable));
    // Back to what the page has already found: whatever is on its way is not needed.
    latest += 1;
    [searching, failure] = [false, undefined];
    draw();
  };

  /** Searches the rest for what the page shows, even when another phrase was on its way. */
  const retry = (missed: readonly Video[]): void => {
    input.value = wanted = phrase;
    void search(missed);
  };

  const submit = (): void => {
    const words = clip(input.value, PHRASE_MAX);
    if ([...words].length < PHRASE_MIN) line.textContent = "Type at least two letters.";
    else searchFor(words);
  };

  const input = el("input", {
    type: "search",
    value: phrase,
    maxlength: PHRASE_MAX,
    "data-k": "phrase",
    placeholder: "Search what is said",
    "aria-label": "Search what is said in these videos",
    onkeydown: (event) => {
      const { key, isComposing, keyCode } = event as KeyboardEvent;
      // Enter also ends the choice of a Japanese or Chinese word. Safari tells that only by the key code.
      if (key === "Enter" && !isComposing && keyCode !== 229) submit();
    },
  });

  // Built once per video, so drawing again does not load the picture again. Trying again can bring its length.
  const pictureOf = (video: Video): HTMLElement => {
    const key = `${video.url} ${video.duration}`;
    const picture = pictures.get(key) ?? thumbnail(video, video.duration);
    pictures.set(key, picture);
    return picture;
  };

  const row = (video: Video): HTMLElement => {
    const at = shown.get(video.url) ?? 0;
    const link = host.canOpenLinks ? watchUrl(video, video.moments[at]!.at) : undefined;
    const source = origin(video);
    const match = matcher(phrase, true);
    return el(
      "li",
      {},
      pictureOf(video),
      el("p", { class: "t cut" }, video.title ?? "Untitled video"),
      el(
        "div",
        { class: "said" },
        // Every quote takes its room, so the buttons below stay where they are from one to the next.
        el("div", { class: "quotes" }, ...video.moments.map((moment, i) => el("p", { class: i === at ? "" : "off" }, ...marked(moment.text, match)))),
        source && el("p", { class: "sm muted source" }, source),
        el(
          "div",
          { class: "row" },
          link && el("button", { "data-k": `o${video.url}`, onclick: () => status.open(link) }, isYouTube(video) ? `Open at ${clock(video.moments[at]!.at)}` : "Open the video page"),
          video.moments.length > 1 &&
            el("button", { class: "plain", "data-k": `n${video.url}`, onclick: () => { shown.set(video.url, (at + 1) % video.moments.length); draw(); } }, nextLabel(video, at)),
        ),
      ),
    );
  };

  /** The videos not searched, so nobody takes the list above for the whole answer. */
  const missedPart = (missed: Video[]): Child => {
    if (missed.length === 0) return null;
    const again = missed.filter((video) => whyMissed(video).retry);
    return el(
      "div",
      { class: "missed" },
      el(
        "ul",
        { "aria-label": "Videos not searched" },
        ...missed.map((video) => el("li", {}, pictureOf(video), el("div", {}, video.title && el("p", { class: "t cut" }, video.title), el("p", { class: "sm bad" }, whyMissed(video).sentence)))),
      ),
      host.canCallTools && again.length > 0 && el("button", { "data-k": "again", "data-k-next": "phrase", onclick: () => retry(again) }, "Try again"),
    );
  };

  const results = (): Child[] => {
    const groups = group(videos);
    const { said, missed } = groups;
    const size = pageSize(groups);
    // A search again can leave fewer pages.
    page = Math.min(page, Math.max(0, Math.ceil(said.length / size) - 1));
    const { back, next } = pager(page, said.length, size);
    const turnTo = (to: number): void => {
      page = to;
      draw();
    };
    const words = notes(groups);
    const key = [phrase, ...said.map(({ url }) => url)].join("\n");
    const asks = host.canSendMessages && said.length > 0;
    return [
      said.length > 0 && el("ul", { class: "list", "aria-label": `Where “${phrase}” is said` }, ...said.slice(page * size, (page + 1) * size).map(row)),
      missedPart(missed),
      (words.length > 0 || back || next || asks) &&
        el(
          "div",
          { class: "ft" },
          words.length > 0 && el("p", { class: "sm muted" }, words.join(" ")),
          (back || next || asks) &&
            el(
              "div",
              { class: "act" },
              el(
                "div",
                {},
                back && el("button", { class: "plain", "data-k": "back", "data-k-next": "next", onclick: () => turnTo(page - 1) }, back),
                next && el("button", { class: "plain", "data-k": "next", "data-k-next": "back", onclick: () => turnTo(page + 1) }, next),
              ),
              asks && el("div", { class: "ask" }, status.ask(key, "Ask for a summary", () => askSummary(phrase, said)), status.under(key)),
            ),
        ),
    ];
  };

  const draw = mount(root, () => {
    // No phrase is said in videos without captions.
    const canSearch = host.canCallTools && videos.some(searchable);
    line.textContent = searching ? "Searching…" : failure ? "" : outcome(phrase, group(videos));
    return [
      el(
        "div",
        { class: "bar" },
        canSearch && el("div", { class: "find" }, input, el("button", { "data-k": "go", onclick: submit }, "Search")),
        canSearch &&
          phrases.length > 1 &&
          el(
            "div",
            { class: "chips", "data-s": "chips", role: "group", "aria-label": "Phrases to search for" },
            ...phrases.map((words, i) => el("button", { "data-k": `c${i}`, "aria-pressed": String(same(words, wanted)), onclick: () => searchFor(words) }, words)),
          ),
        line,
      ),
      failure
        ? el(
            "div",
            { class: "failed", role: "alert" },
            el("p", { class: "bad" }, failure.sentence),
            failure.retry && el("button", { "data-k": "retry", "data-k-next": "phrase", onclick: () => void search(videos.filter(searchable)) }, "Try again"),
          )
        : // What was found before stays until the answer is here.
          el("div", { class: searching ? "busy" : "", "aria-busy": String(searching) }, ...results()),
    ];
  });
  return true;
}
