import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHeaders, fromPayload } from "./limits.ts";
import { UsageMonitor } from "./usage.ts";

type Context = Parameters<UsageMonitor["poll"]>[0];
type Request = ConstructorParameters<typeof UsageMonitor>[1];

const now = Math.floor(Date.now() / 1000);
const model = {
  provider: "openai",
  id: "test",
  baseUrl: "https://api.openai.com/v1",
} as NonNullable<Context["model"]>;
const other = { ...model, id: "other" };

function contextFor(selected = model, { oauth = true, auth = {} } = {}): Context {
  const modelRegistry = {
    isUsingOAuth: () => oauth,
    getProviderAuth: async () => ({ auth: { apiKey: "test-token", ...auth } }),
  };
  return { model: selected, modelRegistry } as unknown as Context;
}

const usageResponse = (percent: number) =>
  Response.json({
    rate_limit: {
      primary_window: { used_percent: percent, limit_window_seconds: 18000, reset_at: now + 600 },
    },
  });

/** A monitor whose requests are answered by a function, and recorded. */
function monitorWith(respond: () => Response | Promise<Response>) {
  const requests: { url: unknown; headers: Record<string, string> }[] = [];
  const request = async (url: unknown, init?: RequestInit) => {
    requests.push({ url, headers: init?.headers as Record<string, string> });
    return respond();
  };
  return { monitor: new UsageMonitor(() => {}, request as Request), requests };
}

test("endpoint and stream payloads", () => {
  const window = { used_percent: 32, limit_window_seconds: 18000, reset_at: now + 600 };
  assert.deepEqual(fromPayload({ rate_limit: { primary_window: window } }), [
    { label: "5h", used: 32, reset: now + 600, window: 18000, kind: "subscription" },
  ]);
  const byId = { codex: { primary: { usedPercent: 12, windowDurationMins: 300 } } };
  assert.equal(fromPayload({ rateLimitsByLimitId: byId })[0]?.used, 12);
  const resetsAt = new Date((now + 100) * 1000).toISOString();
  assert.equal(
    fromPayload({ five_hour: { utilization: 45, resets_at: resetsAt } })[0]?.reset,
    now + 100,
  );
  for (const invalid of [
    null,
    "text",
    [],
    { rate_limit: 1 },
    { rate_limit: { primary_window: { used_percent: "x" } } },
  ]) {
    assert.deepEqual(fromPayload(invalid), [], JSON.stringify(invalid));
  }
});

test("response headers", () => {
  const openai = {
    "X-RateLimit-Limit-Requests": "100",
    "x-ratelimit-remaining-requests": "60",
    "x-ratelimit-reset-requests": "6m0s",
  };
  assert.deepEqual(fromHeaders(openai, now), [
    { label: "req", used: 40, reset: now + 360, window: 60, kind: "throughput" },
  ]);
  const anthropic = {
    "anthropic-ratelimit-tokens-limit": "1000",
    "anthropic-ratelimit-tokens-remaining": "200",
  };
  assert.equal(fromHeaders(anthropic)[0]?.kind, "throughput");
  assert.deepEqual(
    fromHeaders({ "x-ratelimit-limit-tokens": "0", "x-ratelimit-remaining-tokens": "0" }),
    [],
  );
});

test("polling is deduplicated, spaced out and kept per model", async () => {
  const { monitor, requests } = monitorWith(() => usageResponse(20));
  // Forcing skips the one-minute interval, but not a request that is still running.
  await Promise.all([monitor.poll(contextFor()), monitor.poll(contextFor(), true)]);
  await monitor.poll(contextFor());
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.url, "https://chatgpt.com/backend-api/wham/usage");
  assert.deepEqual(requests[0]?.headers, { Authorization: "Bearer test-token" });
  assert.equal(monitor.get(model).limits[0]?.used, 20);
  assert.deepEqual(monitor.get(other).limits, []);
  await monitor.poll(contextFor(), true);
  assert.equal(requests.length, 2);
  monitor.dispose();
});

test("the workspace comes from the login's headers or token, and other headers are dropped", async () => {
  const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "from-token" } };
  const apiKey = `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x`;
  const headers = { "chatgpt-account-id": "from-header", "x-private": "1" };
  for (const [auth, account] of [
    [{ apiKey }, "from-token"],
    [{ apiKey, headers }, "from-header"],
  ] as const) {
    const { monitor, requests } = monitorWith(() => usageResponse(20));
    await monitor.poll(contextFor(model, { auth }));
    assert.deepEqual(requests[0]?.headers, {
      Authorization: `Bearer ${apiKey}`,
      "ChatGPT-Account-Id": account,
    });
    monitor.dispose();
  }
});

test("API throughput does not replace a plan's quota", async () => {
  const { monitor } = monitorWith(() => usageResponse(20));
  await monitor.poll(contextFor());
  monitor.observeHeaders(model, {
    "x-ratelimit-limit-requests": "10",
    "x-ratelimit-remaining-requests": "1",
  });
  assert.equal(monitor.get(model).limits[0]?.label, "5h");
  const rateLimits = { primary: { used_percent: 27, windowDurationMins: 300 } };
  monitor.observeStream(model, { type: "codex.rate_limits", rate_limits: rateLimits });
  assert.equal(monitor.get(model).limits[0]?.used, 27);
  monitor.dispose();
});

test("a denied login is explained and retried after 15 minutes", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { monitor, requests } = monitorWith(() => new Response("{}", { status: 401 }));
  await monitor.poll(contextFor());
  assert.match(monitor.get(model).message!, /denied this login/);
  assert.deepEqual(monitor.get(model).limits, []);
  for (const [minutes, requested] of [
    [14, 1],
    [1, 2],
  ] as const) {
    t.mock.timers.tick(minutes * 60_000);
    await monitor.poll(contextFor());
    assert.equal(requests.length, requested);
  }
  monitor.dispose();
});

test("credentials never leave for API keys, proxies or invalid URLs", async () => {
  const { monitor, requests } = monitorWith(() => usageResponse(20));
  await monitor.poll(contextFor(model, { oauth: false }));
  await monitor.poll(contextFor({ ...model, baseUrl: "https://proxy.example/v1" }));
  await monitor.poll(contextFor({ ...model, baseUrl: "invalid" }));
  await monitor.poll(contextFor(model, { auth: { baseUrl: "https://proxy.example/v1" } }));
  assert.deepEqual(requests, []);
  monitor.dispose();
});

test("a response belongs to the model that was selected when it was requested", async () => {
  let release = (_response: Response) => {};
  const { monitor } = monitorWith(() => new Promise((resolve) => (release = resolve)));
  const context = contextFor();
  const polling = monitor.poll(context);
  await new Promise((resolve) => setTimeout(resolve, 0));
  context.model = other;
  release(usageResponse(44));
  await polling;
  assert.deepEqual(monitor.get(other).limits, []);
  assert.equal(monitor.get(model).limits[0]?.used, 44);
  monitor.dispose();
});

test("disposing aborts the request and records nothing", async () => {
  let changes = 0;
  const request = (_url: unknown, init?: RequestInit) =>
    new Promise((_resolve, reject) =>
      init!.signal!.addEventListener("abort", () => reject(new Error("aborted"))),
    );
  const monitor = new UsageMonitor(() => changes++, request as Request);
  const polling = monitor.poll(contextFor());
  await new Promise((resolve) => setTimeout(resolve, 0));
  monitor.dispose();
  await polling;
  assert.equal(changes, 0);
  assert.deepEqual(monitor.get(model).limits, []);
});
