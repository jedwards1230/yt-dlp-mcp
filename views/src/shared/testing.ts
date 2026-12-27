/** @file Test support: a page for the DOM code to draw into, and a host that records what an app asks of it. */

import { Window } from "happy-dom";
import type { Host } from "./host.ts";

/** Installs a fresh document and returns its root element. */
export function page(): HTMLElement {
  const window = new Window();
  Object.assign(globalThis, { document: window.document, Node: window.Node, HTMLElement: window.HTMLElement, CSS: window.CSS });
  const root = document.createElement("div");
  document.body.append(root);
  return root;
}

export interface FakeHost extends Host {
  calls: { name: string; args: Record<string, unknown> }[];
  links: string[];
  messages: string[];
}

/** A host that can do everything and succeeds, except for what `over` replaces. */
export function fakeHost(over: Partial<Host> = {}): FakeHost {
  const fake: FakeHost = {
    calls: [],
    links: [],
    messages: [],
    canCallTools: true,
    canOpenLinks: true,
    canSendMessages: true,
    callTool: async () => ({}),
    openLink: async () => {},
    sendMessage: async () => {},
    ...over,
  };
  const { callTool, openLink, sendMessage } = fake;
  fake.callTool = (name, args) => (fake.calls.push({ name, args }), callTool(name, args));
  fake.openLink = (url) => (fake.links.push(url), openLink(url));
  fake.sendMessage = (text) => (fake.messages.push(text), sendMessage(text));
  return fake;
}

/** Lets every settled promise run its handlers. */
export const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));
