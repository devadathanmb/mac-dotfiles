import type {
  ExtensionContext,
  MessageEndEvent,
  SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { compactDuration } from "./format.ts";
import { asNumber, asRecord } from "./json.ts";

type Model = NonNullable<ExtensionContext["model"]>;
type Message = MessageEndEvent["message"];
type AssistantMessage = Extract<Message, { role: "assistant" }>;

interface Policy {
  /** Estimated lifetime from the start of the request, when the provider's behavior is known. */
  seconds?: number;
  description: string;
}

export interface CacheRecord extends Policy {
  key: string;
  messageTimestamp: number;
  startedAt: number;
}

export interface CacheSummary {
  /** Percentage of prompt tokens read from the cache on this branch. */
  ratio: number;
  state: string;
  /** Whether the next request is likely to miss the cache. */
  cold: boolean;
  description: string;
}

export const CACHE_ENTRY = "footer-cache-v1";

const HALF_HOUR = 1800;
const TWELVE_HOURS = 43200;
const KNOWN_TTLS: unknown[] = ["30m", "12h"];

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

const cacheKey = (model: Model) =>
  JSON.stringify([model.provider, model.id, model.baseUrl, model.api]);

const isCodex = (model: Model) =>
  model.provider === "openai-codex" &&
  model.api === "openai-codex-responses" &&
  model.baseUrl.replace(/\/+$/, "") === "https://chatgpt.com/backend-api";

const isOpenAi = (model: Model) =>
  model.api === "openai-responses" &&
  URL.canParse(model.baseUrl) &&
  new URL(model.baseUrl).origin === "https://api.openai.com";

function isAnswerFrom(model: Model, message: Message): message is AssistantMessage {
  return (
    message.role === "assistant" &&
    message.provider === model.provider &&
    message.model === model.id &&
    message.stopReason !== "error" &&
    message.stopReason !== "aborted"
  );
}

/** Collect the payload's cache breakpoints without retaining any prompt text. */
function findBreakpoints(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(findBreakpoints);
  return Object.entries(asRecord(value)).flatMap(([key, child]) =>
    key !== "prompt_cache_breakpoint" ? findBreakpoints(child) : child ? [asRecord(child)] : [],
  );
}

function explicitCachePolicy(payload: Record<string, unknown>): Policy {
  const { mode, ttl: requested = "30m" } = asRecord(payload.prompt_cache_options);
  const breakpoints = findBreakpoints(payload);
  if (mode === "explicit" && !breakpoints.length) {
    return { description: "Explicit-only caching without breakpoints; no cache writes requested" };
  }
  const ttls = [requested, ...breakpoints.map(({ ttl = requested }) => ttl)];
  const known = ttls.every((ttl) => KNOWN_TTLS.includes(ttl));
  return {
    // Reads refresh only 30 minutes, even when the original write used 12h.
    ...(known && { seconds: HALF_HOUR }),
    description: `OpenAI minimum coverage; requested write TTL ${requested}; reads refresh 30m, entries may survive longer`,
  };
}

export function cachePolicy(model: Model, payload: unknown): Policy {
  if (isCodex(model))
    return { description: "Codex did not confirm a cache hit with a 30m TTL; expiry unknown" };
  if (!isOpenAi(model))
    return { description: "Provider/transport retention unknown; no verified expiry available" };

  const request = asRecord(payload);
  if (asRecord(model.compat).supportsExplicitPromptCacheMode) return explicitCachePolicy(request);
  switch (request.prompt_cache_retention) {
    case "24h":
      return {
        description:
          "OpenAI extended retention: typically ~30m, up to 24h; exact expiry not exposed",
      };
    case "in_memory":
      return {
        description:
          "OpenAI in-memory retention: typically 5–10m idle, up to 1h; exact expiry not exposed",
      };
    default:
      return {
        description: "OpenAI retention is model/organization dependent; exact expiry not exposed",
      };
  }
}

/** Lifetime that a completed response proves, when it is better than what the request suggested. */
function observedPolicy(model: Model, policy: Policy, data: unknown): Policy | undefined {
  const event = asRecord(data);
  const response = asRecord(event.response);
  const details = asRecord(asRecord(response.usage).input_tokens_details);
  if (isCodex(model)) {
    const hit = event.type === "response.completed" && (asNumber(details.cached_tokens) ?? 0) > 0;
    if (!hit || asRecord(response.prompt_cache_options).ttl !== "30m") return undefined;
    return {
      seconds: HALF_HOUR,
      description:
        "Codex reported cached tokens and a 30m policy; estimated from request start, not a server expiry timestamp",
    };
  }
  const writes = asRecord(details.cache_write_tokens_details);
  const onlyLongWrites =
    (asNumber(writes.ttl_12h_tokens) ?? 0) > 0 &&
    writes.ttl_30m_tokens === 0 &&
    details.cached_tokens === 0;
  if (!policy.seconds || !onlyLongWrites) return undefined;
  return {
    seconds: TWELVE_HOURS,
    description:
      "OpenAI reports exclusively 12h cache writes; minimum coverage, not a deletion deadline",
  };
}

/** Follows one request at a time and estimates how long the cache it leaves behind will live. */
export class CacheTracker {
  private pending: { model: Model; startedAt: number; policy: Policy } | undefined;

  observeRequest(model: Model | undefined, payload: unknown, now = Date.now()): void {
    this.pending = model && { model, startedAt: now, policy: cachePolicy(model, payload) };
  }

  observeStream(data: unknown): void {
    if (!this.pending) return;
    const { model, policy } = this.pending;
    this.pending.policy = observedPolicy(model, policy, data) ?? policy;
  }

  finish(model: Model | undefined, message: Message): CacheRecord | undefined {
    if (message.role !== "assistant") return undefined;
    const pending = this.pending;
    this.pending = undefined;
    // The user may have switched models while the request was running.
    if (!model || !pending || cacheKey(pending.model) !== cacheKey(model)) return undefined;
    if (!isAnswerFrom(model, message) || !Number.isFinite(message.timestamp)) return undefined;
    return {
      ...pending.policy,
      key: cacheKey(model),
      startedAt: pending.startedAt,
      messageTimestamp: message.timestamp,
    };
  }
}

function isCacheRecord(value: unknown, model: Model): value is CacheRecord {
  return asRecord(value).key === cacheKey(model);
}

function secondsLeft(record: CacheRecord | undefined, now: number): number | undefined {
  if (!record?.seconds || !isCount(record.seconds) || !isCount(record.startedAt)) return undefined;
  return Math.max(0, Math.floor((record.startedAt + record.seconds * 1000 - now) / 1000));
}

function describeState(
  cached: boolean,
  left: number | undefined,
): Pick<CacheSummary, "state" | "cold"> {
  if (!cached) return { state: "miss", cold: true };
  if (left === undefined) return { state: "TTL ?", cold: false };
  return left === 0
    ? { state: "TTL elapsed", cold: true }
    : { state: `~${compactDuration(left)}`, cold: false };
}

/** Summarize the selected model's cache use on a branch, or nothing if it has not answered there. */
export function cacheSummary(
  branch: readonly SessionEntry[],
  model: Model | undefined,
  now = Date.now(),
): CacheSummary | undefined {
  if (!model) return undefined;
  let read = 0;
  let prompt = 0;
  let latest: AssistantMessage | undefined;
  let record: CacheRecord | undefined;
  let cached = false;
  let warmed = false;
  for (const entry of branch) {
    if (entry.type === "message" && isAnswerFrom(model, entry.message)) {
      // Pi does not validate session files, so usage may be incomplete.
      const { input, cacheRead, cacheWrite } = asRecord(entry.message.usage);
      if (!isCount(input) || !isCount(cacheRead) || !isCount(cacheWrite)) continue;
      read += cacheRead;
      prompt += input + cacheRead + cacheWrite;
      latest = entry.message;
      cached = cacheRead + cacheWrite > 0;
      warmed = false;
    } else if (
      entry.type === "custom" &&
      entry.customType === CACHE_ENTRY &&
      isCacheRecord(entry.data, model)
    ) {
      record = entry.data;
    } else if (entry.type === "usage" && entry.kind === "cache_warm") {
      // Pi records the model that served the answer, whose ID can differ from the selected one.
      const served = latest?.responseModel ?? latest?.model;
      const { cacheRead, cacheWrite } = asRecord(entry.usage);
      const reused = [cacheRead, cacheWrite].some((count) => isCount(count) && count > 0);
      if (reused && entry.provider === model.provider && entry.model === served) warmed = true;
    }
  }
  if (!latest || prompt <= 0) return undefined;

  const current = record?.messageTimestamp === latest.timestamp ? record : undefined;
  return {
    ratio: Math.floor((read / prompt) * 100),
    // Warming entries lack the request's start and endpoint, so no new deadline can be derived from them.
    ...describeState(cached || warmed, warmed ? undefined : secondsLeft(current, now)),
    description: warmed
      ? "Cache warming reported reuse; refreshed expiry unavailable"
      : (current?.description ??
        "Historical usage has no recorded request TTL/endpoint; expiry unknown"),
  };
}
