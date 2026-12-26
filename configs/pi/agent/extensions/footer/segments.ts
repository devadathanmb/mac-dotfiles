import { homedir } from "node:os";
import type { ContextUsage, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { CacheSummary } from "./cache.ts";
import {
  bar,
  clampPercent,
  clean,
  color,
  compactDuration,
  compactTokens,
  link,
  resetTime,
  SEPARATOR,
  type Tone,
} from "./format.ts";
import type { GitStatus } from "./git.ts";
import type { Limit } from "./limits.ts";
import type { UsageSnapshot } from "./usage.ts";

export interface SessionState {
  model: ExtensionContext["model"];
  effort: string;
  context: ContextUsage | undefined;
  cache: CacheSummary | undefined;
  cost: number;
  elapsedSeconds: number;
}

const EFFORT_TONES: Record<string, Tone> = { max: "warn", xhigh: "warn", high: "fg" };

/** Session details, from the most complete version to the shortest. */
export function sessionOptions({
  model,
  effort,
  context,
  cache,
  cost,
  elapsedSeconds,
}: SessionState): string[] {
  const percent = context?.percent;
  const tone = (percent ?? 0) >= 80 ? "crit" : (percent ?? 0) >= 60 ? "warn" : "accent";
  const name =
    color("accent", "◆") +
    " " +
    color("fg", clean(model?.name || model?.id || "no model")) +
    color("faint", " · ") +
    color(EFFORT_TONES[effort] ?? "dim", effort);
  const percentText = color(
    tone === "accent" ? "fg" : tone,
    percent == null ? "?%" : `${Math.floor(percent)}%`,
  );
  const meter = SEPARATOR + bar(percent ?? 0, 12, tone) + " " + percentText;
  const used = context?.tokens == null ? "?" : compactTokens(context.tokens);
  const size = compactTokens(context?.contextWindow ?? model?.contextWindow ?? 0);
  const tokens = color("dim", `  ${used}/${size}`);
  const cacheText = cache
    ? SEPARATOR +
      color("dim", "cache ") +
      color("muted", `${cache.ratio}%`) +
      " " +
      color(cache.cold ? "warn" : "dim", cache.state)
    : "";
  const price = cost > 0 ? SEPARATOR + color("muted", `$${cost.toFixed(2)}`) : "";
  const age = SEPARATOR + color("dim", compactDuration(elapsedSeconds));
  return [
    name + meter + tokens + cacheText + price + age,
    name + meter + tokens + cacheText + price,
    name + meter + tokens + cacheText,
    name + meter + cacheText,
    name + meter,
    name,
  ];
}

function pathText(cwd: string, short: boolean): string {
  const home = homedir();
  const inHome = cwd === home || cwd.startsWith(`${home}/`);
  const parents = clean(inHome ? `~${cwd.slice(home.length)}` : cwd).split("/");
  const leaf = parents.pop() ?? "";
  const parent = short && parents.length > 2 ? `…/${parents.at(-1)}` : parents.join("/");
  return (parent ? color("dim", `${parent}/`) : "") + color("fg", `\x1b[1m${leaf}`);
}

/** Directory and Git details, from the most complete version to the shortest. */
export function locationOptions(cwd: string, git: GitStatus): string[] {
  const marks = [git.dirty && "*", git.ahead && ` ↑${git.ahead}`, git.behind && ` ↓${git.behind}`];
  const branch = git.branch
    ? SEPARATOR +
      color("dim", "󰘬 ") +
      color("muted", clean(git.branch) + marks.filter(Boolean).join(""))
    : "";
  const changes =
    git.added || git.removed
      ? SEPARATOR + color("ok", `+${git.added}`) + " " + color("crit", `−${git.removed}`)
      : "";
  const short = pathText(cwd, true);
  return [pathText(cwd, false) + branch + changes, short + branch + changes, short + branch, short];
}

/** Color a limit by its level and by how far it runs ahead of an even pace through the window. */
function limitTone(used: number, pace: number | undefined): Tone {
  const lead = pace === undefined ? 0 : used - pace;
  if (used >= 90 || lead > 20) return "crit";
  return used >= 75 || lead > 5 ? "warn" : "ok";
}

function limitRows(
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
    const tone = limitTone(used, pace);
    return (
      color("label", label.padEnd(labelWidth)) +
      " " +
      (show.meter ? bar(used, 10, tone, pace) + " " : "") +
      color(tone, `${Math.floor(used)}%`.padStart(4)) +
      (resets[index] ? color("label", ` ${resets[index].padStart(resetWidth)}`) : "")
    );
  });
}

/** One row per limit, from the most complete version to the shortest, or a link when usage is unknown. */
export function usageOptions({ limits, url }: UsageSnapshot, now: number): string[][] {
  if (!limits.length)
    return [url ? [color("dim", "usage ") + link(url, color("label", "↗ /usage"))] : []];
  return [
    limitRows(limits, now, { meter: true, reset: true }),
    limitRows(limits, now, { meter: false, reset: true }),
    limitRows(limits, now, { meter: false, reset: false }),
  ];
}
