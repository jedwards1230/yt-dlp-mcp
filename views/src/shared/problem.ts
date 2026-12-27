/**
 * @file A failure as one plain sentence for the person. The server's errors are
 * written for the model: they name flags, settings and yt-dlp's own output.
 */

export interface Problem {
  sentence: string;
  /** Whether the same call could work a moment later. */
  retry: boolean;
}

// In the order tried. The wording these look for is in docs/CONTRACT.md §6; a change there falls back to `otherwise`.
const KNOWN: readonly [RegExp, string, boolean][] = [
  [/not a bot|too many requests|HTTP Error 429/i, "The video site is turning down requests at the moment.", true],
  [/timed out|server busy/i, "This took too long to load.", true],
  [/request was canceled/, "This was stopped before it finished.", true],
  [/^video .* is unavailable: |^the video is unavailable: /, "This video isn't available: it may be private, removed or not out yet.", false],
  [/^no (manual |automatic )?subtitles in language (?!.*available manual: none; auto: none)/, "This video has captions, but not the ones asked for.", false],
  [/^no (manual |automatic )?subtitles in language |which this server cannot convert|subtitle track is .* larger than/, "There are no captions to read for this video.", false],
  [/single[- ]video|is not an http\(s\) URL|is not allowed; allowed hosts/, "This isn't the address of a video that can be opened here.", false],
  [/^query /, "The words to search for are missing or too long.", false],
];

/** What to tell the person about `err`; `otherwise` when it is nothing known. */
export function problem(err: unknown, otherwise: string): Problem {
  const message = err instanceof Error ? err.message : String(err);
  const [, sentence, retry] = KNOWN.find(([pattern]) => pattern.test(message)) ?? [, otherwise, true];
  return { sentence, retry };
}
