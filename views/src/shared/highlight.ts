/** @file Finding a phrase in what was said, and marking it. */

import { el, type Child } from "./dom.ts";

/** Matches a phrase anywhere, whatever its case, spacing or kind of apostrophe. Undefined for less than two characters. */
export function matcher(phrase: string): RegExp | undefined {
  const words = phrase.trim();
  if ([...words].length < 2) return undefined;
  const pattern = words
    .replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")
    .replace(/['’]/g, "['’]")
    .replace(/\s+/g, "\\s+");
  return new RegExp(pattern, "giu");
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
