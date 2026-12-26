import type { ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import { asNumber, asRecord } from "./json.ts";

export interface CacheUse {
  /** Percentage of prompt tokens read from the cache on this branch. */
  ratio: number;
  /** Whether the latest answer neither read nor wrote the cache. */
  missed: boolean;
}

/** Sum up the selected model's prompt-cache use on a branch, if it has answered there. */
export function cacheUse(
  branch: readonly SessionEntry[],
  model: ExtensionContext["model"],
): CacheUse | undefined {
  let read = 0;
  let prompt = 0;
  let missed = false;
  for (const entry of branch) {
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    const { provider, model: id, stopReason, usage } = entry.message;
    if (provider !== model?.provider || id !== model.id) continue;
    if (stopReason === "error" || stopReason === "aborted") continue;
    // Pi does not validate session files, so usage may be incomplete.
    const { input, cacheRead, cacheWrite } = asRecord(usage);
    const [fresh, reads, writes] = [asNumber(input), asNumber(cacheRead), asNumber(cacheWrite)];
    if (fresh === undefined || reads === undefined || writes === undefined) continue;
    read += reads;
    prompt += fresh + reads + writes;
    missed = reads + writes === 0;
  }
  return prompt > 0 ? { ratio: Math.floor((read / prompt) * 100), missed } : undefined;
}
