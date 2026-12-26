import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type CacheSummary, cacheSummary } from "./cache.ts";
import { resetTime } from "./format.ts";
import type { UsageMonitor, UsageSnapshot } from "./usage.ts";

function explainCache({ ratio, state, description }: CacheSummary): string {
  return [
    `Cache ${ratio}% · ${state}`,
    description,
    "Ratio: cache reads / (uncached input + cache reads + cache writes), cumulative on the active branch for this model; warming excluded.",
    "~ = estimated from request start, not a server expiry timestamp. TTL elapsed does not prove eviction or guarantee the next request will miss.",
  ].join("\n");
}

function explainUsage({ limits, source, message, url }: UsageSnapshot): string {
  if (!limits.length) {
    return [
      `${message ?? "Usage not reported"}.`,
      ...(url ? [`Check ${url}`] : []),
      "API throughput limits and subscription quotas are separate; only exposed data can be displayed.",
    ].join("\n");
  }
  const now = Date.now() / 1000;
  const rows = limits.map(({ label, used, reset }) => {
    const resets = reset ? `; resets ${resetTime(reset, now)}` : "";
    return `${label}: ${used.toFixed(1)}% used${resets}`;
  });
  return [...rows, `Source: ${source}`].join("\n");
}

export function registerCommands(pi: ExtensionAPI, monitor: UsageMonitor): void {
  pi.registerCommand("cache", {
    description: "Explain prompt-cache hit ratio and estimated TTL",
    handler: async (_args, ctx) => {
      const summary = cacheSummary(ctx.sessionManager.getBranch(), ctx.model);
      const missing = "No successful prompt usage recorded for the selected model on this branch.";
      ctx.ui.notify(summary ? explainCache(summary) : missing, "info");
    },
  });

  pi.registerCommand("usage", {
    description: "Refresh provider quota and explain usage availability",
    handler: async (_args, ctx) => {
      await monitor.poll(ctx, true);
      const snapshot = monitor.get(ctx.model);
      ctx.ui.notify(explainUsage(snapshot), snapshot.limits.length ? "info" : "warning");
    },
  });
}
