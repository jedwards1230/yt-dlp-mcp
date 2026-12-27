/** @file Numbers, dates and text as the apps show them. */

/** 412380 → "412K", 1204911 → "1.2M". */
export function shortCount(n: number): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: n >= 999_500 ? 1 : 0,
  }).format(n);
}

/** "2026-02-11" → "Feb 11, 2026"; undefined for anything else. */
export function day(iso: string): string | undefined {
  // Read as UTC and shown as UTC, so the day never shifts with the time zone.
  const date = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00Z`) : undefined;
  if (!date || Number.isNaN(date.getTime())) return undefined;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** 398 → "6:38", 3738 → "1:02:18". */
export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const [h, m, s] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, String(total % 60).padStart(2, "0")];
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** One line of at most `max` characters: control characters and runs of whitespace become one space. */
export function clip(value: string, max: number): string {
  const line = [...value.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim()];
  return line.length > max ? `${line.slice(0, max - 1).join("").trimEnd()}…` : line.join("");
}
