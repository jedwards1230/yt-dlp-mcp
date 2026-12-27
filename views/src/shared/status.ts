import { el } from "./dom.ts";
import type { Host } from "./host.ts";

type State = "sending" | "sent" | "failed";

/**
 * Buttons that send something to the chat, and the line under them that says
 * what became of it. A message goes out once: its button stays off after that.
 */
export interface StatusLine {
  /** The button for the message `key` stands for. The label starts with "Ask". */
  ask(key: string, label: string, message: () => string): HTMLButtonElement;
  /**
   * The line, telling of `key`. Draw it right under the button, empty or not: a
   * live region that appears together with its text may not be read out.
   */
  under(key: string): HTMLElement;
  /** Opens a link; the line tells when that failed. */
  open(url: string): void;
}

const SAYS: Record<State, string> = {
  sending: "Sending to the chat…",
  sent: "Sent to the chat.",
  failed: "The chat didn't take the message. Try again.",
};

export function statusLine(host: Host): StatusLine {
  const node = el("p", { class: "sent", role: "status", tabindex: -1, "data-k": "sent" });
  const states = new Map<string, State>();
  // The page may be drawn again while a message is on its way, so the button to change is the newest.
  const buttons = new Map<string, HTMLButtonElement>();
  let shown: string | undefined;

  const say = (words: string, bad: boolean): void => node.replaceChildren(...(words ? [el("span", { class: bad ? "bad" : "" }, words)] : []));
  const refresh = (key: string): void => {
    const state = states.get(key);
    if (shown === key) say(state ? SAYS[state] : "", state === "failed");
    const button = buttons.get(key);
    if (!button) return;
    const off = state === "sending" || state === "sent";
    // A button that is switched off loses the focus, and the keyboard would start again at the top.
    if (off && button === document.activeElement) node.focus({ preventScroll: true });
    button.disabled = off;
  };

  const send = async (key: string, message: string): Promise<void> => {
    states.set(key, "sending");
    refresh(key);
    try {
      await host.sendMessage(message);
      states.set(key, "sent");
    } catch {
      states.set(key, "failed");
    }
    refresh(key);
  };

  return {
    ask(key, label, message) {
      const button = el("button", { class: "primary", "data-k": "ask", onclick: () => void send(key, message()) }, label);
      buttons.set(key, button);
      refresh(key);
      return button;
    },
    under(key) {
      shown = key;
      refresh(key);
      return node;
    },
    open(url) {
      if (shown !== undefined) refresh(shown);
      host.openLink(url).catch(() => say("The link wasn't opened.", true));
    },
  };
}
