import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { resetTime } from "./format.ts";
import type { UsageMonitor, UsageSnapshot } from "./usage.ts";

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
  pi.registerCommand("usage", {
    description: "Refresh provider quota and explain usage availability",
    handler: async (_args, ctx) => {
      await monitor.poll(ctx, true);
      const snapshot = monitor.get(ctx.model);
      ctx.ui.notify(explainUsage(snapshot), snapshot.limits.length ? "info" : "warning");
    },
  });
}
