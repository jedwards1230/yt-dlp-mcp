/** @file Messages an app sends to the chat in the user's name. */

export interface Message {
  /** The text for the chat, with a link per video so the model can act on it. */
  message: string;
  /** The same request in one short line, for the app itself. */
  shown: string;
}

const PLAIN: Record<string, string> = { "[": "(", "]": ")", "<": "‹", ">": "›", "`": "'", "\\": "/", "“": '"', "”": '"' };

/**
 * An uploader's words for a message sent in the user's name. The chat may render
 * Markdown or HTML, so the characters that make links, images, tags and code are
 * swapped for lookalikes: a title must not turn into a link to somewhere else, nor
 * close its own quotes. Pass it one line (`clip`).
 */
export function quoted(words: string): string {
  return `“${words.replace(/[[\]<>`\\“”]/g, (char) => PLAIN[char] ?? "")}”`;
}
