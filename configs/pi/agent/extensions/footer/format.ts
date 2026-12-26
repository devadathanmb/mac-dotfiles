const PALETTE = {
  fg: "d1d5db",
  muted: "8b949e",
  label: "767f8a",
  dim: "636c76",
  faint: "373e47",
  accent: "9a8cf5",
  ghost: "535a63",
  ok: "56d364",
  warn: "e3b341",
  crit: "ff7b72",
  separator: "4b525b",
};
export type Tone = keyof typeof PALETTE;

export function color(tone: Tone, text: string): string {
  const [red, green, blue] = [0, 2, 4].map((at) => parseInt(PALETTE[tone].slice(at, at + 2), 16));
  return `\x1b[38;2;${red};${green};${blue}m${text}\x1b[0m`;
}

export const SEPARATOR = color("separator", " ⏐ ");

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
export function bar(percent: number, width: number, tone: Tone, pace = 0): string {
  const cells = (value: number) => Math.round((clampPercent(value) * width) / 100);
  const filled = Math.min(width, Math.max(percent > 0 ? 1 : 0, cells(percent)));
  const paced = Math.max(filled, cells(pace));
  return (
    color(tone, "━".repeat(filled)) +
    color("ghost", "━".repeat(paced - filled)) +
    color("faint", "─".repeat(width - paced))
  );
}
