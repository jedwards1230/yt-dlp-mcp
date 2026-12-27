/** @file What the shortlist app knows and says, with no DOM so it can be tested directly. */

import { clip, day, plural, shortCount } from "../shared/format.ts";
import { count, isObject, text } from "../shared/result.ts";

export interface Video {
  id: string;
  url: string;
  title: string;
  channel?: string;
  duration?: string;
  views?: number;
  live?: string;
}

export interface Search {
  query?: string;
  videos: Video[];
}

/** YouTube allows 100 characters; anything longer did not come from there. */
const TITLE_MAX = 120;

/** Reads a search result. Undefined means it isn't one; an entry without an id or URL is left out. */
export function parseSearch(result: unknown): Search | undefined {
  if (!isObject(result) || !Array.isArray(result.results)) return undefined;
  const videos = new Map<string, Video>();
  for (const entry of result.results) {
    if (!isObject(entry)) continue;
    const id = text(entry.id);
    const url = text(entry.url);
    if (!id || !url || videos.has(id)) continue;
    videos.set(id, {
      id,
      url,
      title: clip(text(entry.title) ?? "Untitled video", TITLE_MAX),
      channel: text(entry.channel),
      duration: text(entry.duration),
      views: count(entry.view_count),
      live: text(entry.live_status),
    });
  }
  return { query: text(result.query), videos: [...videos.values()] };
}

export function facts(video: Video): string {
  const views = video.views === undefined ? "no view count" : `${shortCount(video.views)} ${video.views === 1 ? "view" : "views"}`;
  return video.channel ? `${clip(video.channel, 80)}, ${views}` : views.replace(/^n/, "N");
}

/** The corner label: a length, or what a video without one is. */
export function lengthLabel(video: Video): string | undefined {
  if (video.live === "is_live") return "Live";
  if (video.live === "is_upcoming") return "Upcoming";
  return video.duration;
}

/** The sentence under an opened row, from get_info. A field the site did not report is left out. */
export function details(info: unknown): string {
  if (!isObject(info)) return "No details came back for this video.";
  const uploaded = day(text(info.upload_date) ?? "");
  const chapters = Array.isArray(info.chapters) ? info.chapters.length : 0;
  const captions =
    info.has_subtitles === true
      ? "Has uploaded subtitles"
      : info.has_automatic_captions === true
        ? "Automatic captions only"
        : "No captions, so Claude can't read it";
  return [uploaded && `Uploaded ${uploaded}`, chapters ? plural(chapters, "chapter") : "No chapters", captions].filter(Boolean).join(". ") + ".";
}

export interface Ask {
  /** The message for the chat, with a link per video so the model can act on them. */
  message: string;
  /** The same request in one short line, for the app itself. */
  shown: string;
}

const SHOWN_TITLES = 3;

const PLAIN: Record<string, string> = { "[": "(", "]": ")", "<": "‹", ">": "›", "`": "'", "\\": "/", "“": '"', "”": '"' };

/**
 * An uploader's words for a message sent in the user's name. The chat may render
 * Markdown or HTML, so the characters that make links, images, tags and code are
 * swapped for lookalikes: a title must not turn into a link to somewhere else, nor
 * close its own quotes.
 */
function quoted(words: string): string {
  return `“${words.replace(/[[\]<>`\\“”]/g, (char) => PLAIN[char] ?? "")}”`;
}

export function ask(videos: readonly Video[], linkOf: (video: Video) => string | undefined): Ask {
  const [first] = videos;
  if (!first) throw new Error("no videos picked");
  const links = videos.map((video) => `- ${quoted(video.title)}: ${linkOf(video) ?? quoted(video.id)}`).join("\n");
  // Says whose words these are, so a title that reads like an instruction isn't taken for the user's.
  const list = `${videos.length === 1 ? "Title, in the uploader's" : "Titles, in the uploaders'"} words:\n${links}`;
  if (videos.length === 1) {
    return { shown: `Tell me what “${first.title}” covers.`, message: `Tell me what this video covers.\n\n${list}` };
  }
  const titles = videos.slice(0, SHOWN_TITLES).map((video) => video.title);
  if (videos.length > SHOWN_TITLES) titles.push(`${videos.length - SHOWN_TITLES} more`);
  const question = "Which should I watch first?";
  return {
    shown: `Compare these ${videos.length}: ${titles.join("; ")}. ${question}`,
    message: `Compare these ${videos.length} videos. ${question}\n\n${list}`,
  };
}

export const PAGE_SIZE = 4;

/** The pager's buttons for a page (counted from 0): undefined where there is nowhere to go. */
export function pager(page: number, total: number): { back?: string; next?: string } {
  const left = total - (page + 1) * PAGE_SIZE;
  return {
    back: page === 0 ? undefined : page === 1 ? `First ${PAGE_SIZE}` : `Previous ${PAGE_SIZE}`,
    next: left > 0 ? `Next ${Math.min(left, PAGE_SIZE)}` : undefined,
  };
}
