/** @file What the inside app knows and says, with no DOM so it can be tested directly. */

import { clip, clock, day, shortCount } from "../shared/format.ts";
import { quoted } from "../shared/message.ts";
import { count, isObject, text } from "../shared/result.ts";
import type { Line } from "../shared/transcript.ts";

export interface Chapter {
  start: number;
  /** Undefined when the site gave no end and no chapter follows. */
  end?: number;
  title: string;
}

export interface Info {
  id: string;
  url: string;
  title: string;
  /** The lines under the title. A field the site did not report is left out. */
  facts: string[];
  duration?: string;
  live?: string;
  description?: string;
  chapters: Chapter[];
  /** The video has more chapters than the server lists. */
  moreChapters: boolean;
  hasCaptions: boolean;
  /** The language to ask the captions in, so a quote is what was said and not a translation. */
  lang: string;
}

const TITLE_MAX = 120;

/** Reads a get_info result. Undefined means it isn't one. */
export function parseInfo(result: unknown): Info | undefined {
  if (!isObject(result)) return undefined;
  const id = text(result.id);
  const url = text(result.url);
  if (!id || !url) return undefined;
  const [channel, views, likes] = [text(result.channel), count(result.view_count), count(result.like_count)];
  const join = (...parts: (string | undefined)[]): string => parts.filter(Boolean).join(", ");
  return {
    id,
    url,
    title: clip(text(result.title) ?? "Untitled video", TITLE_MAX),
    facts: [
      join(channel && clip(channel, 80), day(text(result.upload_date) ?? "")),
      join(views === undefined ? undefined : `${shortCount(views)} ${views === 1 ? "view" : "views"}`, likes === undefined ? undefined : `${shortCount(likes)} ${likes === 1 ? "like" : "likes"}`),
    ].filter(Boolean),
    duration: text(result.duration),
    live: text(result.live_status),
    description: text(result.description)?.trim(),
    chapters: parseChapters(result.chapters, count(result.duration_seconds)),
    moreChapters: result.chapters_truncated === true,
    hasCaptions: result.has_subtitles === true || result.has_automatic_captions === true,
    lang: captionLang(result),
  };
}

function parseChapters(value: unknown, length: number | undefined): Chapter[] {
  const entries = (Array.isArray(value) ? value : []).filter(isObject).flatMap((entry) => {
    const start = count(entry.start_seconds);
    return start === undefined ? [] : [{ start, end: count(entry.end_seconds), title: clip(text(entry.title) ?? "Untitled part", TITLE_MAX) }];
  });
  return entries.map(({ start, end, title }, i) => ({ start, title, end: [end, entries[i + 1]?.start, length].find((s) => s !== undefined && s > start) }));
}

/**
 * The track to read: an uploaded one in the language spoken, else the captions
 * made automatically from it. "en" where that is as good, as it is the server's
 * default: the model's own transcript calls then find these captions already read.
 */
function captionLang(info: Record<string, unknown>): string {
  const original = text(info.automatic_captions_original);
  const spoken = text(info.language) ?? original?.replace(/-orig$/, "") ?? "en";
  const uploaded = (Array.isArray(info.subtitle_languages) ? info.subtitle_languages : []).filter((code) => typeof code === "string");
  const exact = uploaded.find((code) => code === spoken);
  if (exact) return exact;
  // The server finds a named track ("en-eEY6OEpapPo") by "en", but not one of a region.
  if (/^en\b/.test(spoken)) return uploaded.includes("en") ? "en" : (uploaded.find((code) => /^en-[A-Z]{2}$/.test(code)) ?? "en");
  return uploaded.find((code) => code.startsWith(`${spoken}-`)) ?? original ?? spoken;
}

/** 206 → "3 min", 41 → "41 sec". */
export function length(seconds: number): string {
  if (seconds < 60) return `${seconds} sec`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** How many chapters show at once, so the page stays clear of the 1000 px a chat may cut it off at. */
export const PAGE_SIZE = 5;

const OPENING_CHARS = 150;

/**
 * The first words said in a chapter, "" when nothing is. Undefined means the
 * lines read so far do not settle it and `complete` says there are more.
 */
export function opening(lines: readonly Line[], { start, end = Infinity }: Chapter, complete: boolean): string | undefined {
  let words = "";
  for (const line of lines) {
    if (line.at < start) continue;
    if (line.at >= end) return words;
    words = `${words} ${line.text}`.trim();
    if (words.length > OPENING_CHARS) return `${words.slice(0, OPENING_CHARS).replace(/\s+\S*$/, "")}…`;
  }
  return complete ? words : undefined;
}

/** The message about the video, or about one part of it. */
export function askAbout(info: Info, link: string | undefined, chapter?: Chapter): string {
  const video = `${quoted(info.title)}: ${link ?? quoted(info.id)}`;
  if (!chapter) return `Summarize this video.\n\nTitle, in the uploader's words:\n- ${video}`;
  const { start, end, title } = chapter;
  const span = end === undefined ? `${clock(start)} to the end` : `${clock(start)} to ${clock(end)}`;
  // Says whose words these are, so a title that reads like an instruction isn't taken for the user's.
  return `Tell me what one part of this video covers, from ${span}.\n\nTitles, in the uploader's words:\n- Video ${video}\n- Part ${quoted(title)}`;
}
