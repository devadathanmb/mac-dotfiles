import { clampPercent } from "./format.ts";
import { asNumber, asRecord } from "./json.ts";

export interface Limit {
  label: string;
  /** Percentage of the window that is used. */
  used: number;
  /** When the window resets, in Unix seconds. */
  reset: number | undefined;
  /** Length of the window in seconds. */
  window: number;
  /** API request and token rates are not a plan's allowance, so they are kept apart. */
  kind: "subscription" | "throughput";
}

type Headers = Record<string, string | undefined>;

const FIVE_HOURS = 5 * 3600;
const SEVEN_DAYS = 7 * 86400;
const UNIT_SECONDS: Record<string, number> = { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400 };

function windowLabel(seconds: number): string {
  if (seconds % 86400 === 0) return `${seconds / 86400}d`;
  return seconds % 3600 === 0 ? `${seconds / 3600}h` : `${seconds / 60}m`;
}

/** Read Unix seconds or a date string. */
function parseTime(value: unknown): number | undefined {
  const seconds = asNumber(value) ?? (typeof value === "string" ? Date.parse(value) / 1000 : NaN);
  return Number.isFinite(seconds) ? seconds : undefined;
}

/** Read a duration such as "6m0s" in seconds. */
function parseDuration(value: string | undefined): number | undefined {
  if (!value || !/^(?:\d+(?:\.\d+)?(?:ms|s|m|h|d))+$/.test(value)) return undefined;
  const parts = value.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h|d)/g);
  return [...parts].reduce((sum, [, count, unit]) => sum + Number(count) * UNIT_SECONDS[unit!]!, 0);
}

function subscription(used: number, reset: unknown, window: number): Limit {
  return {
    label: windowLabel(window),
    used: clampPercent(used),
    reset: parseTime(reset),
    window,
    kind: "subscription",
  };
}

function anthropicPlan(headers: Headers): Limit[] {
  return (
    [
      ["5h", FIVE_HOURS],
      ["7d", SEVEN_DAYS],
    ] as const
  ).flatMap(([key, window]) => {
    const used = asNumber(headers[`anthropic-ratelimit-unified-${key}-utilization`]);
    if (used === undefined) return [];
    return subscription(used * 100, headers[`anthropic-ratelimit-unified-${key}-reset`], window);
  });
}

function codexPlan(headers: Headers): Limit[] {
  return (
    [
      ["primary", FIVE_HOURS],
      ["secondary", SEVEN_DAYS],
    ] as const
  ).flatMap(([key, fallback]) => {
    const used = asNumber(headers[`x-codex-${key}-used-percent`]);
    const window = (asNumber(headers[`x-codex-${key}-window-minutes`]) ?? fallback / 60) * 60;
    if (used === undefined || window <= 0) return [];
    return subscription(used, headers[`x-codex-${key}-reset-at`], window);
  });
}

function apiThroughput(headers: Headers, now: number): Limit[] {
  return (
    [
      ["requests", "req"],
      ["tokens", "tok"],
    ] as const
  ).flatMap(([key, label]) => {
    for (const prefix of ["x-ratelimit", "anthropic-ratelimit"]) {
      // OpenAI puts the resource last, Anthropic puts the field last.
      const read = (field: string) =>
        headers[`${prefix}-${field}-${key}`] ?? headers[`${prefix}-${key}-${field}`];
      const maximum = asNumber(read("limit"));
      const remaining = asNumber(read("remaining"));
      if (maximum === undefined || maximum <= 0 || remaining === undefined) continue;
      const wait = parseDuration(read("reset"));
      const reset = wait === undefined ? parseTime(read("reset")) : now + wait;
      return [
        {
          label,
          used: clampPercent((1 - remaining / maximum) * 100),
          reset,
          window: 60,
          kind: "throughput",
        },
      ];
    }
    return [];
  });
}

/** Read limits from response headers, preferring plan quotas over API throughput. */
export function fromHeaders(headers: Record<string, string>, now = Date.now() / 1000): Limit[] {
  const lower = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
  );
  const plan = [...anthropicPlan(lower), ...codexPlan(lower)];
  return plan.length ? plan.slice(0, 2) : apiThroughput(lower, now);
}

/** Read plan quotas from a usage endpoint's response or a provider stream event. */
export function fromPayload(payload: unknown): Limit[] {
  const root = asRecord(payload);
  const buckets = asRecord(
    asRecord(root.rateLimitsByLimitId).codex ??
      root.rateLimits ??
      root.rate_limits ??
      root.rate_limit ??
      root,
  );
  const codex = (
    [
      ["primary", FIVE_HOURS],
      ["secondary", SEVEN_DAYS],
    ] as const
  ).flatMap(([key, fallback]) => {
    const bucket = asRecord(buckets[key] ?? buckets[`${key}_window`]);
    const used = asNumber(bucket.usedPercent ?? bucket.used_percent);
    const minutes = asNumber(bucket.windowDurationMins) ?? fallback / 60;
    const window = asNumber(bucket.limit_window_seconds) ?? minutes * 60;
    if (used === undefined || window <= 0) return [];
    return subscription(used, bucket.resetsAt ?? bucket.reset_at, window);
  });
  const anthropic = (
    [
      ["five_hour", FIVE_HOURS],
      ["seven_day", SEVEN_DAYS],
    ] as const
  ).flatMap(([key, window]) => {
    const bucket = asRecord(root[key]);
    const used = asNumber(bucket.utilization);
    return used === undefined ? [] : subscription(used, bucket.resets_at, window);
  });
  return [...codex, ...anthropic].slice(0, 2);
}
