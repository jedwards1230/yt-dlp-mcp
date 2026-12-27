/** @file What the shortlist app knows and says, with no DOM so it can be tested directly. */

import { clip, day, plural, shortCount } from "../shared/format.ts";
import { quoted } from "../shared/message.ts";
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

/** Channel and views. What the site did not report is left out. */
export function facts({ channel, views }: Video): string {
  return [channel && clip(channel, 80), views !== undefined && `${shortCount(views)} ${views === 1 ? "view" : "views"}`].filter(Boolean).join(", ");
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

/** The message about the videos picked, with a link per video so the model can act on it. */
export function ask(videos: readonly Video[], linkOf: (video: Video) => string | undefined): string {
  const links = videos.map((video) => `- ${quoted(video.title)}: ${linkOf(video) ?? quoted(video.id)}`).join("\n");
  // Says whose words these are, so a title that reads like an instruction isn't taken for the user's.
  return videos.length === 1
    ? `Tell me what this video covers.\n\nTitle, in the uploader's words:\n${links}`
    : `Compare these ${videos.length} videos. Which should I watch first?\n\nTitles, in the uploaders' words:\n${links}`;
}

export const PAGE_SIZE = 4;
