import { el, type Child } from "./dom.ts";
import type { Host } from "./host.ts";
import type { Message } from "./message.ts";

/** The line that says what became of a message sent to the chat or a link. */
export interface StatusLine {
  /**
   * Goes into every drawing, empty or not: a live region that appears together
   * with its text may not be read out.
   */
  readonly node: HTMLElement;
  /** Whether a message is on its way. */
  readonly sending: boolean;
  /** Empties the line, unless a message is on its way. */
  clear(): void;
  /** Sends a message, one at a time. `kept` says what a refused message leaves in place. */
  send(message: Message, kept?: string): Promise<void>;
  open(url: string): void;
}

export function statusLine(host: Host): StatusLine {
  const node = el("p", { class: "sent", role: "status" });
  let sending = false;
  const say = (...parts: Child[]): void => node.replaceChildren(...parts.map((part) => (part instanceof Node ? part : String(part))));
  const clear = (): void => {
    if (!sending) node.replaceChildren();
  };
  return {
    node,
    get sending() {
      return sending;
    },
    clear,
    async send({ message, shown }, kept) {
      if (sending) return;
      sending = true;
      say("Sending to chat…");
      try {
        await host.sendMessage(message);
        say(el("b", {}, "Sent to chat: "), shown);
      } catch {
        say(el("span", { class: "bad" }, ["The chat didn't take the message.", kept].filter(Boolean).join(" ")));
      } finally {
        sending = false;
      }
    },
    open(url) {
      clear();
      host.openLink(url).catch(() => say(el("span", { class: "bad" }, "The link wasn't opened.")));
    },
  };
}
