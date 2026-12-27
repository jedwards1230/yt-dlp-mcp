/** @file Captions as get_video_transcript returns them with timestamps on, read page by page. */

import type { Host } from "./host.ts";
import { count, isObject } from "./result.ts";

export interface Line {
  /** Whole seconds from the start of the video. */
  at: number;
  text: string;
}

export interface Page {
  lines: Line[];
  /** How many lines the whole transcript has. */
  total: number;
  /** Where the next page starts; undefined on the last one. */
  next?: number;
  automatic: boolean;
  /** The captions are a machine translation, not the language spoken. */
  translated: boolean;
}

/** The most lines the server puts on a page. It also stops at 40,000 bytes, so a page often has fewer. */
const PAGE_LINES = 2000;

/** Reads one page. Undefined means it isn't one. */
export function parsePage(result: unknown): Page | undefined {
  if (!isObject(result) || typeof result.text !== "string") return undefined;
  const lines = result.text.split("\n").flatMap((line): Line[] => {
    const match = /^\[(?:(\d+):)?(\d\d):(\d\d)\] ?(.*)$/.exec(line);
    if (!match?.[4]) return [];
    return [{ at: Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]), text: match[4] }];
  });
  const start = count(result.offset) ?? 0;
  const next = count(result.next_offset);
  return {
    lines,
    total: count(result.total_segments) ?? lines.length,
    // A page that does not move on would be read for ever.
    next: result.has_more === true && next !== undefined && next > start ? next : undefined,
    automatic: result.source === "auto",
    translated: result.auto_translated === true,
  };
}

export interface Transcript {
  readonly lines: readonly Line[];
  readonly total: number;
  readonly automatic: boolean;
  readonly translated: boolean;
  /** Whether every line is here. */
  readonly complete: boolean;
  /** Reads the next page. Calls made while one is on its way share it; a failed page can be asked for again. */
  more(): Promise<void>;
}

/**
 * A video's captions, starting with `first` when the first page is already here.
 * The server keeps a transcript it has read, so later pages need no new lookup.
 */
export function transcript(host: Host, args: { url: string; lang?: string; source?: string }, first?: Page): Transcript {
  const lines: Line[] = [...(first?.lines ?? [])];
  let last = first;
  let reading: Promise<void> | undefined;

  const read = async (): Promise<void> => {
    const offset = last?.next ?? 0;
    const page = parsePage(await host.callTool("get_video_transcript", { ...args, timestamps: true, offset, limit: PAGE_LINES }));
    if (!page) throw new Error("The transcript came back in a form this page can't read.");
    lines.push(...page.lines);
    last = page;
  };

  return {
    lines,
    get total() {
      return last?.total ?? 0;
    },
    get automatic() {
      return last?.automatic ?? false;
    },
    get translated() {
      return last?.translated ?? false;
    },
    get complete() {
      return last !== undefined && last.next === undefined;
    },
    more() {
      if (last && last.next === undefined) return Promise.resolve();
      reading ??= read().finally(() => (reading = undefined));
      return reading;
    },
  };
}
