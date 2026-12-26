import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { cacheUse } from "./cache.ts";

type Model = NonNullable<Parameters<typeof cacheUse>[1]>;

const sol = { provider: "openai-codex", id: "gpt-6.2-sol" } as Model;

const answer = (input: number, cacheRead: number, cacheWrite = 0, changes: object = {}) =>
  ({
    type: "message",
    message: {
      role: "assistant",
      provider: sol.provider,
      model: sol.id,
      stopReason: "stop",
      usage: { input, cacheRead, cacheWrite },
      ...changes,
    },
  }) as unknown as SessionEntry;

test("the ratio covers the whole branch and rounds down", () => {
  const branch = [answer(100, 0, 900), answer(1, 999)];
  assert.deepEqual(cacheUse(branch, sol), { ratio: 49, missed: false });
});

test("a miss is an answer that neither read nor wrote the cache", () => {
  assert.equal(cacheUse([answer(1, 99), answer(100, 0)], sol)?.missed, true);
  assert.equal(cacheUse([answer(100, 0), answer(1, 99)], sol)?.missed, false);
  assert.equal(cacheUse([answer(10, 0, 90)], sol)?.missed, false);
});

test("only the selected model's successful answers count", () => {
  const ignored = [
    answer(100, 0, 0, { model: "gpt-6-luna" }),
    answer(100, 0, 0, { provider: "openai" }),
    answer(100, 0, 0, { stopReason: "error" }),
    answer(100, 0, 0, { stopReason: "aborted" }),
    answer(100, 0, 0, { usage: undefined }),
    answer(100, 0, 0, { usage: { input: 100 } }),
    { type: "message", message: { role: "user", content: "hi" } } as unknown as SessionEntry,
    { type: "custom", customType: "footer-cache-v1" } as unknown as SessionEntry,
  ];
  assert.equal(cacheUse(ignored, sol), undefined);
  assert.deepEqual(cacheUse([answer(1, 99), ...ignored], sol), { ratio: 99, missed: false });
  assert.equal(cacheUse([answer(1, 99)], undefined), undefined);
});
