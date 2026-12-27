/**
 * @file The only file that talks to the MCP Apps SDK. An app passes its
 * drawing functions to startApp and gets a small Host back: what this host can
 * do, and calls that turn every kind of failure into a thrown Error. Its message
 * is written for the model; `problem` says it to the person.
 */

import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import type { CallToolResult } from "@modelcontextprotocol/client";
import { showState } from "./dom.ts";
import { problem } from "./problem.ts";
import { errorText, structuredOf } from "./result.ts";

export interface Host {
  /** Whether the app may call tools on its own server. */
  readonly canCallTools: boolean;
  readonly canOpenLinks: boolean;
  readonly canSendMessages: boolean;
  /** Runs a tool on this app's own server and returns its structured result. */
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  openLink(url: string): Promise<void>;
  /** Puts a message into the chat as the user. */
  sendMessage(text: string): Promise<void>;
}

export interface AppOptions {
  name: string;
  root: HTMLElement;
  /** What to say while the tool runs. */
  loading(args: Record<string, unknown>): string;
  /** What to say when the tool fails and there is nothing more exact to tell. */
  failed: string;
  /**
   * Draws a successful result. Returning false means it was not what this app shows.
   * `args` are the tool's arguments, empty when the client did not send them.
   */
  draw(result: unknown, host: Host, args: Record<string, unknown>): boolean;
}

/** Opening a link or sending a message may wait for the user to agree. */
const USER_ANSWER_MS = 10 * 60_000;

export function startApp(options: AppOptions): void {
  const { root } = options;
  const app = new App({ name: options.name, version: "1.0.0" });

  let args: Record<string, unknown> = {};

  // Every handler is registered before connect(), or an early result is lost.
  app.ontoolinput = (input) => {
    args = input.arguments ?? {};
    showState(root, options.loading(args));
  };

  app.ontoolresult = (result) => {
    try {
      if (result.isError) {
        showState(root, problem(errorText(result), options.failed).sentence, undefined, "error");
      } else if (!options.draw(structuredOf(result), hostFor(app), args)) {
        showState(root, "This result can't be shown here", "The full answer is in the chat.", "error");
      }
    } catch (err) {
      console.error(err);
      showState(root, "Something went wrong while drawing this", "The full answer is in the chat.", "error");
    }
  };

  app.ontoolcancelled = () => showState(root, "This was stopped before it finished.");
  app.onhostcontextchanged = applyHostContext;
  app.onteardown = async () => ({});
  app.onerror = (err) => console.error(err);

  app.connect().then(
    () => applyHostContext(app.getHostContext() ?? {}),
    (err: unknown) => {
      console.error(err);
      showState(root, "Couldn't connect to the chat app", undefined, "error");
    },
  );
}

function hostFor(app: App): Host {
  const can = app.getHostCapabilities();
  return {
    canCallTools: can?.serverTools !== undefined,
    canOpenLinks: can?.openLinks !== undefined,
    canSendMessages: can?.message !== undefined,
    async callTool(name, args) {
      const result: CallToolResult = await app.callServerTool({ name, arguments: args });
      if (result.isError) throw new Error(errorText(result));
      return structuredOf(result);
    },
    async openLink(url) {
      const { isError } = await app.openLink({ url }, { timeout: USER_ANSWER_MS });
      if (isError) throw new Error("The link wasn't opened.");
    },
    async sendMessage(text) {
      const { isError } = await app.sendMessage({ role: "user", content: [{ type: "text", text }] }, { timeout: USER_ANSWER_MS });
      if (isError) throw new Error("The message wasn't sent.");
    },
  };
}

/** Takes on the host's look. Cosmetic, so a bad value never blocks the content. */
function applyHostContext(context: McpUiHostContext): void {
  try {
    if (context.theme) applyDocumentTheme(context.theme);
    if (context.styles?.variables) applyHostStyleVariables(context.styles.variables);
    if (context.styles?.css?.fonts) applyHostFonts(context.styles.css.fonts);
    for (const [side, px] of Object.entries(context.safeAreaInsets ?? {})) {
      document.documentElement.style.setProperty(`--safe-${side}`, `${px}px`);
    }
  } catch (err) {
    console.error(err);
  }
}
