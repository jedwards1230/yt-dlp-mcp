/** @file Reading a tool result, which may come from any host or gateway: nothing about its shape is taken for granted. */

import type { CallToolResult } from "@modelcontextprotocol/client";
import { clip } from "./format.ts";

type Result = Pick<CallToolResult, "content" | "structuredContent">;

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The structured result, or the same JSON from the text item when a gateway dropped it. */
export function structuredOf(result: Result): unknown {
  if (result.structuredContent !== undefined && result.structuredContent !== null) return result.structuredContent;
  try {
    return JSON.parse(textOf(result));
  } catch {
    return undefined;
  }
}

export function errorText(result: Result): string {
  return textOf(result).trim() || "The tool gave no reason.";
}

/** Why a call failed, short enough to show under what the user did. */
export const reasonOf = (err: unknown): string => clip(err instanceof Error ? err.message : String(err), 200);

function textOf(result: Result): string {
  return (result.content ?? []).flatMap((item) => (item.type === "text" ? [item.text] : [])).join("\n");
}

// Readers for single fields: the value when it has the right type, else undefined.
export const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
export const count = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);
