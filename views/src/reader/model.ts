/** @file What the reader app knows and says, with no DOM so it can be tested directly. */

import { clip, clock } from "../shared/format.ts";
import { quoted } from "../shared/message.ts";
import { count, isObject, text } from "../shared/result.ts";
import { parsePage, type Line, type Page } from "../shared/transcript.ts";

export interface Chapter {
  start: number;
  title: string;
}

export interface Reading {
  id: string;
  url: string;
  title: string;
  chapters: Chapter[];
  first: Page;
  /** Names the same captions again, so the server finds the transcript it has just read. */
  track: { lang?: string; source?: string };
}

/** Reads a show_transcript result. Undefined means it isn't one. */
export function parseReading(result: unknown, args: Record<string, unknown>): Reading | undefined {
  const first = parsePage(result);
  if (!first || !isObject(result)) return undefined;
  const id = text(result.video_id);
  const url = text(result.url);
  if (!id || !url) return undefined;
  const chapters = (Array.isArray(result.chapters) ? result.chapters : []).filter(isObject).flatMap((entry): Chapter[] => {
    const start = count(entry.start_seconds);
    const title = text(entry.title);
    return start === undefined || !title ? [] : [{ start, title: clip(title, 120) }];
  });
  return {
    id,
    url,
    title: clip(text(result.title) ?? "Untitled video", 120),
    chapters: chapters.sort((a, b) => a.start - b.start),
    first,
    // Without the arguments, what the server reports it used is the next best.
    track: args.url === undefined ? { lang: text(result.lang), source: text(result.source) } : { lang: text(args.lang), source: text(args.source) },
  };
}

/** What a reader should know before trusting the words. Undefined for captions someone uploaded. */
export function origin({ automatic, translated }: { automatic: boolean; translated: boolean }): string | undefined {
  if (translated) return "Automatic captions, translated by machine. Expect wrong words.";
  if (automatic) return "Automatic captions. Some words may be wrong.";
  return undefined;
}

export interface Paragraph {
  /** When its first line is said. */
  at: number;
  text: string;
  /** The chapter that starts with it. */
  heading?: string;
}

const ENOUGH = 170;
const SENTENCE_END = /[.?!…]["'”’)]?$/;
/** A line in which one sentence ends and the next one starts. */
const SENTENCE_BREAK = /^(.*?[.?!…]["'”’)]?)\s+(\S.*)$/;
/** Automatic captions have no full stops, so a paragraph ends here at the latest. */
const TOO_LONG = 320;

/**
 * Joins caption lines, which break anywhere, into paragraphs that end with a
 * sentence where there is one. A paragraph's time is that of the line its first
 * words are in.
 */
export function paragraphs(lines: readonly Line[], chapters: readonly Chapter[]): Paragraph[] {
  const result: Paragraph[] = [];
  let current: Paragraph | undefined;
  let next = 0;
  for (const line of lines) {
    let heading: string | undefined;
    for (; next < chapters.length && chapters[next]!.start <= line.at; next++) heading = chapters[next]!.title;
    const enough = current !== undefined && current.text.length > ENOUGH;
    if (!current || heading !== undefined || current.text.length > TOO_LONG || (enough && SENTENCE_END.test(current.text))) {
      result.push((current = { at: line.at, text: line.text, heading }));
      continue;
    }
    const [, end, start] = (enough && SENTENCE_BREAK.exec(line.text)) || [];
    current.text += ` ${end ?? line.text}`;
    if (start) result.push((current = { at: line.at, text: start }));
  }
  return result;
}

/** The message about one part. */
export function askAbout(reading: Reading, link: string | undefined, { at, text: words }: Paragraph): string {
  // Says whose words these are, so captions that read like an instruction aren't taken for the user's.
  return (
    `Explain what this video says at ${clock(at)}.\n\n` +
    `Words from the video's captions, and its title in the uploader's words:\n- ${quoted(clip(words, 600))}\n- Video ${quoted(reading.title)}: ${link ?? quoted(reading.id)}`
  );
}
