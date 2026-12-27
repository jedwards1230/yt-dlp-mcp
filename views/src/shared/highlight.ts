/** @file Finding a phrase in what was said, and marking it. */

import { el, type Child } from "./dom.ts";

/** A letter or digit of an alphabet that puts spaces between words; the last of them is Armenian. */
const IN_WORD = "(?=[\\0-\\u058F])[\\p{L}\\p{Nd}]";

/**
 * Matches a phrase whatever its case, spacing or kind of apostrophe. Undefined
 * for less than two characters. With `wordStart` it finds what the server counts
 * as a mention: not "hanger" in "changer" (insideWord in internal/mcpserver/moments.go).
 */
export function matcher(phrase: string, wordStart = false): RegExp | undefined {
  const words = phrase.trim();
  if ([...words].length < 2) return undefined;
  const pattern = words
    .replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")
    .replace(/['’]/g, "['’]")
    .replace(/\s+/g, "\\s+");
  const before = wordStart && new RegExp(`^${IN_WORD}`, "u").test(words) ? `(?<!${IN_WORD})` : "";
  return new RegExp(before + pattern, "giu");
}

/** The text with every match in a `mark`. */
export function marked(text: string, match: RegExp | undefined): Child[] {
  if (!match) return [text];
  const parts: Child[] = [];
  let from = 0;
  for (const found of text.matchAll(match)) {
    parts.push(text.slice(from, found.index), el("mark", {}, found[0]));
    from = found.index + found[0].length;
  }
  return [...parts, text.slice(from)];
}
