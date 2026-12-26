import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { CACHE_ENTRY, cachePolicy, type CacheRecord, cacheSummary, CacheTracker } from "./cache.ts";

type Model = Parameters<typeof cachePolicy>[0];
type Message = Parameters<CacheTracker["finish"]>[1];

const at = 1_800_000_000_000;
const openai = {
  provider: "openai",
  id: "gpt-6.1-sol",
  api: "openai-responses",
  baseUrl: "https://api.openai.com/v1",
  compat: { supportsExplicitPromptCacheMode: true },
} as Model;
const codex = {
  provider: "openai-codex",
  id: "gpt-6.2-sol",
  api: "openai-codex-responses",
  baseUrl: "https://chatgpt.com/backend-api",
} as Model;
const payload = { input: [{ content: "private" }], prompt_cache_options: { ttl: "30m" } };

const answer = (model: Model, changes: object = {}) =>
  ({
    role: "assistant",
    provider: model.provider,
    model: model.id,
    timestamp: at,
    stopReason: "stop",
    usage: { input: 100, cacheRead: 900, cacheWrite: 0 },
    ...changes,
  }) as Message;
const messageEntry = (message: Message) => ({ type: "message", message }) as SessionEntry;
const recordEntry = (data: CacheRecord | undefined) =>
  ({ type: "custom", customType: CACHE_ENTRY, data }) as SessionEntry;

/** Track one request through its stream events to its final message. */
function track(model: Model, request: unknown, event?: unknown): CacheRecord | undefined {
  const tracker = new CacheTracker();
  tracker.observeRequest(model, request, at);
  tracker.observeStream(event);
  return tracker.finish(model, answer(model));
}

const trackedHistory = () => [messageEntry(answer(openai)), recordEntry(track(openai, payload))];

test("an estimate counts down from the start of the request", () => {
  const history = trackedHistory();
  const stateAfter = (seconds: number) => cacheSummary(history, openai, at + seconds * 1000)?.state;
  assert.equal(stateAfter(60), "~29m");
  assert.equal(stateAfter(1770), "~30s");
  assert.equal(stateAfter(1800), "TTL elapsed");
  assert.equal(cacheSummary(history, openai, at + 1_800_000)?.cold, true);
});

test("history without a matching record has no known lifetime", () => {
  const history = trackedHistory();
  assert.equal(cacheSummary(history.slice(0, 1), openai, at)?.state, "TTL ?");
  assert.equal(
    cacheSummary(history, { ...openai, baseUrl: "https://proxy.example" }, at)?.state,
    "TTL ?",
  );
  assert.equal(cacheSummary(history, { ...openai, id: "other" }, at), undefined);
});

test("records hold no prompt text or payload", () => {
  assert.doesNotMatch(JSON.stringify(track(openai, payload)), /private|input|prompt_cache_options/);
});

test("lifetimes come from the endpoint and its settings, not from the model's name", () => {
  const seconds = (model: Model, request: unknown) => cachePolicy(model, request).seconds;
  assert.equal(seconds(openai, {}), 1800);
  assert.equal(
    seconds(openai, { prompt_cache_options: { ttl: "12h" } }),
    1800,
    "reads refresh only 30m",
  );
  assert.equal(seconds(openai, { prompt_cache_options: { ttl: "bogus" } }), undefined);
  assert.equal(seconds(openai, { prompt_cache_options: { mode: "explicit" } }), undefined);
  const breakpoint = (ttl: string) => ({
    prompt_cache_options: { mode: "explicit" },
    input: [{ content: [{ prompt_cache_breakpoint: { ttl } }] }],
  });
  assert.equal(seconds(openai, breakpoint("12h")), 1800);
  assert.equal(seconds(openai, breakpoint("bogus")), undefined);
  assert.equal(
    seconds({ ...openai, compat: {} } as Model, { prompt_cache_retention: "24h" }),
    undefined,
  );
  for (const baseUrl of ["https://api.openai.com.evil", "https://proxy.example", "invalid"]) {
    assert.equal(seconds({ ...openai, baseUrl }, payload), undefined, baseUrl);
  }
});

test("Codex needs a completed cache hit with a 30m policy", () => {
  const event = (ttl: string | undefined, cached = 900, type = "response.completed") => ({
    type,
    response: {
      prompt_cache_retention: "24h",
      prompt_cache_options: ttl && { ttl },
      usage: { input_tokens_details: { cached_tokens: cached } },
    },
  });
  const confirmed = track(codex, { prompt_cache_key: "private" }, event("30m"));
  assert.equal(confirmed?.seconds, 1800);
  assert.doesNotMatch(JSON.stringify(confirmed), /private|prompt_cache_key/);
  for (const unconfirmed of [
    event(undefined),
    event("30m", 0),
    event("30m", 900, "response.created"),
    event("12h"),
  ]) {
    assert.equal(track(codex, {}, unconfirmed)?.seconds, undefined, JSON.stringify(unconfirmed));
  }
  const proxy = { ...codex, baseUrl: "https://proxy.example/backend-api" };
  assert.equal(track(proxy, {}, event("30m"))?.seconds, undefined);
});

test("responses that only write 12h entries extend the estimate", () => {
  const writes = { ttl_12h_tokens: 1000, ttl_30m_tokens: 0 };
  const details = { cached_tokens: 0, cache_write_tokens_details: writes };
  const event = {
    type: "response.completed",
    response: { usage: { input_tokens_details: details } },
  };
  assert.equal(track(openai, { prompt_cache_options: { ttl: "12h" } }, event)?.seconds, 43200);
});

test("failed requests and model switches leave no record", () => {
  const tracker = new CacheTracker();
  tracker.observeRequest(openai, payload, at);
  assert.equal(tracker.finish(openai, answer(openai, { stopReason: "aborted" })), undefined);
  tracker.observeRequest(openai, payload, at);
  assert.equal(tracker.finish({ ...openai, id: "other" }, answer(openai)), undefined);
});

test("the ratio is cumulative, and the state follows the last response", () => {
  const miss = answer(openai, {
    timestamp: at + 1000,
    usage: { input: 1000, cacheRead: 0, cacheWrite: 0 },
  });
  const history = [...trackedHistory(), messageEntry(miss)];
  const summary = cacheSummary(history, openai, at);
  assert.deepEqual([summary?.ratio, summary?.state, summary?.cold], [45, "miss", true]);
});

test("warming proves reuse, but not a new deadline", () => {
  const usage = { input: 1000, cacheRead: 0, cacheWrite: 0 };
  const miss = answer(openai, { usage, responseModel: "served-id" });
  const stateAfterWarming = (model: string, warmUsage: unknown = { cacheRead: 1000 }) => {
    const warm = { type: "usage", kind: "cache_warm", provider: "openai", model, usage: warmUsage };
    const summary = cacheSummary([messageEntry(miss), warm as SessionEntry], openai, at);
    assert.equal(summary?.ratio, 0, "warming does not count towards the ratio");
    return summary?.state;
  };
  assert.equal(stateAfterWarming("served-id"), "TTL ?");
  assert.equal(stateAfterWarming("another-model"), "miss");
  assert.equal(stateAfterWarming("served-id", null), "miss");
});

test("only valid lifetimes produce a countdown", () => {
  for (const ttl of [null, "constructor", ["30m"], 30]) {
    const policy = cachePolicy(openai, { prompt_cache_options: { ttl } });
    assert.equal(policy.seconds, undefined, JSON.stringify(ttl));
  }
  const record = track(openai, payload)!;
  for (const invalid of [{ seconds: -1 }, { seconds: "1800" }, { startedAt: null }]) {
    const stored = recordEntry({ ...record, ...invalid } as CacheRecord);
    const summary = cacheSummary([messageEntry(answer(openai)), stored], openai, at);
    assert.equal(summary?.state, "TTL ?", JSON.stringify(invalid));
  }
});

test("missing and invalid token counts are ignored", () => {
  for (const usage of [undefined, {}, { input: NaN, cacheRead: 0, cacheWrite: 0 }]) {
    const invalid = answer(openai, { usage });
    assert.equal(cacheSummary([messageEntry(invalid)], openai, at), undefined);
  }
});
