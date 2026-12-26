import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";

/** Theme colors that show how close a value is to its limit. */
export type Level = Extract<ThemeColor, "accent" | "success" | "warning" | "error">;

export const separator = (theme: Theme) => theme.fg("borderMuted", " ⏐ ");

export const link = (url: string, text: string) => `\x1b]8;;${url}\x07${text}\x1b]8;;\x07`;

/** Replace control characters, which could otherwise move the cursor or break the row. */
export const clean = (text: string) => text.replace(/[\x00-\x1f\x7f-\x9f]/g, " ");

export const clampPercent = (value: number) => Math.max(0, Math.min(100, value));

export function compactTokens(count: number): string {
  if (count >= 1e6) return `${+(count / 1e6).toFixed(1)}M`;
  return count >= 1000 ? `${Math.floor(count / 1000)}k` : `${Math.floor(count)}`;
}

export function compactDuration(seconds: number): string {
  if (seconds >= 3600) return `${Math.floor(seconds / 3600)}h${Math.floor((seconds % 3600) / 60)}m`;
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m` : `${seconds}s`;
}

/** Time left until a reset within a day, or its weekday and time after that. Both times are in seconds. */
export function resetTime(reset: number, now: number): string {
  const seconds = Math.max(0, reset - now);
  if (!seconds) return "now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) {
    const minutes = String(Math.floor((seconds % 3600) / 60)).padStart(2, "0");
    return `${Math.floor(seconds / 3600)}h ${minutes}m`;
  }
  const date = new Date(reset * 1000);
  const day = date.toLocaleDateString("en-US", { weekday: "short" });
  const time = date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  return `${day} ${time.replace(/\s/, "").toLowerCase()}`;
}

/** A meter for a percentage, with an optional lighter mark showing the expected pace. */
export function bar(theme: Theme, percent: number, width: number, level: Level, pace = 0): string {
  const cells = (value: number) => Math.round((clampPercent(value) * width) / 100);
  const filled = Math.min(width, Math.max(percent > 0 ? 1 : 0, cells(percent)));
  const paced = Math.max(filled, cells(pace));
  return (
    theme.fg(level, "━".repeat(filled)) +
    theme.fg("dim", "━".repeat(paced - filled)) +
    theme.fg("borderMuted", "─".repeat(width - paced))
  );
}
