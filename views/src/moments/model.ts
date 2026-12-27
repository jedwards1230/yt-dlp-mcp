/** @file What the moments app knows and says, with no DOM so it can be tested directly. */

import { clip, clock, plural } from "../shared/format.ts";
import { quoted } from "../shared/message.ts";
import { problem, type Problem } from "../shared/problem.ts";
import { count, isObject, text } from "../shared/result.ts";
import { watchUrl } from "../shared/video.ts";

/** How many videos with quotes show at once: fewer next to a long list of those not searched, so the page stays short. */
export const pageSize = ({ missed }: Groups): number => (missed.length > 2 ? 1 : 2);
/** The server's limits on a phrase, in characters. */
export const PHRASE_MIN = 2;
export const PHRASE_MAX = 100;

export interface Moment {
  at: number;
  text: string;
}

/** What came of searching a video; the server's own words for it. */
const STATUSES = ["searched", "no_captions", "other_language", "failed", "not_finished"] as const;
export type Status = (typeof STATUSES)[number];

export interface Video {
  id: string;
  /** Also what tells the videos of a search apart. */
  url: string;
  /** Unknown for a video that could not be read. */
  title?: string;
  duration?: string;
  status: Status;
  reason: string;
  automatic: boolean;
  /** The captions are a machine translation, not the language spoken. */
  translated: boolean;
  mentions: number;
  /** Where it is said. Mentions close together share one. */
  moments: Moment[];
  /** It is said again after the last of `moments`. */
  more: boolean;
}

export interface Search {
  phrase: string;
  related: string[];
  lang?: string;
  videos: Video[];
}

/** Reads a show_video_moments result. Undefined means it isn't one. */
export function parseSearch(result: unknown): Search | undefined {
  if (!isObject(result) || !Array.isArray(result.videos)) return undefined;
  const phrase = text(result.phrase);
  const videos = result.videos.filter(isObject).flatMap(parseVideo);
  if (!phrase || videos.length === 0) return undefined;
  return {
    phrase: clip(phrase, PHRASE_MAX),
    related: (Array.isArray(result.related) ? result.related : []).flatMap((words) => (text(words) ? [clip(words, PHRASE_MAX)] : [])),
    lang: text(result.lang),
    videos,
  };
}

function parseVideo(entry: Record<string, unknown>): Video[] {
  const url = text(entry.url);
  if (!url) return [];
  const title = text(entry.title);
  const moments = (Array.isArray(entry.moments) ? entry.moments : []).filter(isObject).flatMap((moment): Moment[] => {
    const [at, words] = [count(moment.start_seconds), text(moment.text)];
    return at === undefined || !words ? [] : [{ at, text: clip(words, 400) }];
  });
  const mentions = count(entry.mentions) ?? moments.length;
  // Neither an outcome this page doesn't know nor mentions without a quote may pass for "searched and not said".
  const known = STATUSES.find((status) => status === entry.status);
  const unquoted = known === "searched" && mentions > 0 && moments.length === 0;
  return [
    {
      id: text(entry.video_id) ?? "",
      url,
      title: title && clip(title, 120),
      duration: text(entry.duration),
      status: known === undefined || unquoted ? "failed" : known,
      reason: text(entry.reason) ?? "",
      automatic: entry.source === "auto",
      translated: entry.auto_translated === true,
      mentions,
      moments,
      more: entry.more_moments === true,
    },
  ];
}

/** Whether the words of a video can be searched at all, whatever the phrase. */
export const searchable = ({ status }: Video): boolean => status !== "no_captions" && status !== "other_language";

/**
 * `videos` after those in `asked` were searched again. One the answer leaves
 * out counts as failed: what it said about another phrase no longer holds.
 */
export function merge(videos: readonly Video[], asked: readonly Video[], answer: readonly Video[]): Video[] {
  return videos.map((video) => {
    if (!asked.includes(video)) return video;
    const found = answer.find(({ url }) => url === video.url);
    if (!found) return { ...video, status: "failed", reason: "", mentions: 0, moments: [], more: false };
    // A video that fails now may have told its name before.
    return { ...found, title: found.title ?? video.title, duration: found.duration ?? video.duration };
  });
}

export interface Groups {
  /** Where the phrase is said, most often first. */
  said: Video[];
  /** Searched, and not said. */
  silent: Video[];
  /** Nothing to search in. */
  without: Video[];
  /** Not searched, though the phrase may be said there. */
  missed: Video[];
}

export function group(videos: readonly Video[]): Groups {
  const searched = videos.filter(({ status }) => status === "searched");
  return {
    said: searched.filter(({ moments }) => moments.length > 0).sort((a, b) => b.mentions - a.mentions),
    silent: searched.filter(({ moments }) => moments.length === 0),
    without: videos.filter((video) => !searchable(video)),
    missed: videos.filter((video) => searchable(video) && video.status !== "searched"),
  };
}

/** The line that tells what the search came to. */
export function outcome(phrase: string, { said, silent, missed }: Groups): string {
  const searched = said.length + silent.length;
  if (searched === 0) return "None of these videos could be searched.";
  const found = said.length === 0 ? `Nobody says “${phrase}” in the ${searched === 1 ? "one video" : `${searched} videos`} searched.` : `Said in ${said.length} of ${plural(searched, "video")} searched.`;
  return missed.length > 0 ? `${found} ${missed.length} not searched.` : found;
}

const names = (videos: readonly Video[]): string => videos.map(({ title }) => (title ? `“${clip(title, 60)}”` : "a video without a name")).join(", ");

/** What there is to say about the videos that show no quote. */
export function notes({ said, silent, without }: Groups): string[] {
  const none = without.filter(({ status }) => status === "no_captions");
  const other = without.filter(({ status }) => status === "other_language");
  return [
    // When nobody says it, the outcome has already said so.
    said.length > 0 && silent.length > 0 && `Not said in ${names(silent)}.`,
    none.length > 0 && `No captions to search in ${names(none)}.`,
    other.length > 0 && `Captions only in other languages in ${names(other)}.`,
  ].filter((note) => note !== false);
}

/** Why a video in `missed` was not searched. */
export function whyMissed({ status, reason }: Video): Problem {
  if (status === "not_finished") return { sentence: "Not searched yet: the time ran out.", retry: true };
  return problem(reason, "This video couldn't be searched.");
}

/** Where the words come from, when a reader should know. */
export function origin({ automatic, translated }: Video): string | undefined {
  if (translated) return "Automatic captions, translated by machine.";
  return automatic ? "From automatic captions." : undefined;
}

export function nextLabel({ moments, more }: Video, at: number): string {
  return `Next mention (${at + 1} of ${moments.length}${more ? "+" : ""})`;
}

/** The chat message that asks what the videos say. */
export function askSummary(phrase: string, videos: readonly Video[]): string {
  const line = (video: Video): string =>
    `- ${quoted(video.title ?? "Untitled video")}, at ${video.moments.map(({ at }) => clock(at)).join(", ")}: ${watchUrl(video) ?? quoted(video.id)}`;
  return `Sum up what these videos say about ${quoted(phrase)}.\n\nTheir titles, in the uploaders' words, and when it is said:\n${videos.map(line).join("\n")}`;
}

export function loading(args: Record<string, unknown>): string {
  const phrase = text(args.phrase);
  return phrase ? `Searching what is said for “${clip(phrase, PHRASE_MAX)}”…` : "Searching what is said…";
}
