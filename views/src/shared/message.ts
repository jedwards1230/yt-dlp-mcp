/** @file Other people's words in a message an app sends to the chat in the user's name. */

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
