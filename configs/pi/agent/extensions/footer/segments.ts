import { homedir } from "node:os";
import type {
  ContextUsage,
  ExtensionContext,
  Theme,
  ThemeColor,
} from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { CacheUse } from "./cache.ts";
import {
  bar,
  clampPercent,
  clean,
  compactDuration,
  compactTokens,
  type Level,
  link,
  resetTime,
  separator,
} from "./format.ts";
import type { GitStatus } from "./git.ts";
import type { Limit } from "./limits.ts";
import type { UsageSnapshot } from "./usage.ts";

export interface SessionState {
  model: ExtensionContext["model"];
  effort: string;
  context: ContextUsage | undefined;
  cache: CacheUse | undefined;
  cost: number;
  elapsedSeconds: number;
}

const EFFORT_COLORS: Record<string, ThemeColor> = {
  max: "warning",
  xhigh: "warning",
  high: "text",
};

/** Session details, from the most complete version to the shortest. */
export function sessionOptions(theme: Theme, state: SessionState): string[] {
  const { model, effort, context, cache, cost, elapsedSeconds } = state;
  const divider = separator(theme);
  const percent = context?.percent;
  const level = (percent ?? 0) >= 80 ? "error" : (percent ?? 0) >= 60 ? "warning" : "accent";
  const name =
    theme.fg("accent", "◆") +
    " " +
    theme.fg("text", clean(model?.name || model?.id || "no model")) +
    theme.fg("borderMuted", " · ") +
    theme.fg(EFFORT_COLORS[effort] ?? "dim", effort);
  const percentText = theme.fg(
    level === "accent" ? "text" : level,
    percent == null ? "?%" : `${Math.floor(percent)}%`,
  );
  const meter = divider + bar(theme, percent ?? 0, 12, level) + " " + percentText;
  const used = context?.tokens == null ? "?" : compactTokens(context.tokens);
  const size = compactTokens(context?.contextWindow ?? model?.contextWindow ?? 0);
  const tokens = theme.fg("dim", `  ${used}/${size}`);
  const cacheText = cache
    ? divider +
      theme.fg("dim", "cache ") +
      theme.fg("muted", `${cache.ratio}%`) +
      (cache.missed ? theme.fg("warning", " miss") : "")
    : "";
  const price = cost > 0 ? divider + theme.fg("muted", `$${cost.toFixed(2)}`) : "";
  const age = divider + theme.fg("dim", compactDuration(elapsedSeconds));
  return [
    name + meter + tokens + cacheText + price + age,
    name + meter + tokens + cacheText + price,
    name + meter + tokens + cacheText,
    name + meter + cacheText,
    name + meter,
    name,
  ];
}

function pathText(theme: Theme, cwd: string, short: boolean): string {
  const home = homedir();
  const inHome = cwd === home || cwd.startsWith(`${home}/`);
  const parents = clean(inHome ? `~${cwd.slice(home.length)}` : cwd).split("/");
  const leaf = parents.pop() ?? "";
  const parent = short && parents.length > 2 ? `…/${parents.at(-1)}` : parents.join("/");
  return (parent ? theme.fg("dim", `${parent}/`) : "") + theme.fg("text", theme.bold(leaf));
}

/** Directory and Git details, from the most complete version to the shortest. */
export function locationOptions(theme: Theme, cwd: string, git: GitStatus): string[] {
  const divider = separator(theme);
  const marks = [git.dirty && "*", git.ahead && ` ↑${git.ahead}`, git.behind && ` ↓${git.behind}`];
  const branch = git.branch
    ? divider +
      theme.fg("dim", "󰘬 ") +
      theme.fg("muted", clean(git.branch) + marks.filter(Boolean).join(""))
    : "";
  const changes =
    git.added || git.removed
      ? divider + theme.fg("success", `+${git.added}`) + " " + theme.fg("error", `−${git.removed}`)
      : "";
  const short = pathText(theme, cwd, true);
  return [
    pathText(theme, cwd, false) + branch + changes,
    short + branch + changes,
    short + branch,
    short,
  ];
}

/** Color a limit by its level and by how far it runs ahead of an even pace through the window. */
function limitLevel(used: number, pace: number | undefined): Level {
  const lead = pace === undefined ? 0 : used - pace;
  if (used >= 90 || lead > 20) return "error";
  return used >= 75 || lead > 5 ? "warning" : "success";
}

function limitRows(
  theme: Theme,
  limits: Limit[],
  now: number,
  show: { meter: boolean; reset: boolean },
): string[] {
  const resets = limits.map(({ reset }) => (show.reset && reset ? resetTime(reset, now) : ""));
  const resetWidth = Math.max(...resets.map(visibleWidth));
  const labelWidth = Math.max(...limits.map(({ label }) => label.length));
  return limits.map(({ label, used, reset, window, kind }, index) => {
    const paced = kind === "subscription" && reset !== undefined;
    const pace = paced ? clampPercent((1 - (reset - now) / window) * 100) : undefined;
    const level = limitLevel(used, pace);
    return (
      theme.fg("muted", label.padEnd(labelWidth)) +
      " " +
      (show.meter ? bar(theme, used, 10, level, pace) + " " : "") +
      theme.fg(level, `${Math.floor(used)}%`.padStart(4)) +
      (resets[index] ? theme.fg("muted", ` ${resets[index].padStart(resetWidth)}`) : "")
    );
  });
}

/** One row per limit, from the most complete version to the shortest, or a link when usage is unknown. */
export function usageOptions(
  theme: Theme,
  { limits, url }: UsageSnapshot,
  now: number,
): string[][] {
  if (!limits.length)
    return [url ? [theme.fg("dim", "usage ") + link(url, theme.fg("muted", "↗ /usage"))] : []];
  return [
    limitRows(theme, limits, now, { meter: true, reset: true }),
    limitRows(theme, limits, now, { meter: false, reset: true }),
    limitRows(theme, limits, now, { meter: false, reset: false }),
  ];
}
