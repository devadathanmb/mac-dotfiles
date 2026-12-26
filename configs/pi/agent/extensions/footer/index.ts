import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CACHE_ENTRY, CacheTracker } from "./cache.ts";
import { registerCommands } from "./commands.ts";
import { Footer } from "./footer.ts";
import { UsageMonitor } from "./usage.ts";

export default function (pi: ExtensionAPI) {
  let footer: Footer | undefined;
  const cache = new CacheTracker();
  const usage = new UsageMonitor(() => footer?.requestRender());
  registerCommands(pi, usage);

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    ctx.ui.setFooter((tui, _theme, data) => (footer = new Footer(pi, ctx, tui, data, usage)));
  });
  pi.on("before_provider_request", (event, ctx) => cache.observeRequest(ctx.model, event.payload));
  pi.on("after_provider_response", (event, ctx) => usage.observeHeaders(ctx.model, event.headers));
  pi.on("provider_stream_event", (event, ctx) => {
    cache.observeStream(event.data);
    usage.observeStream(ctx.model, event.data);
  });
  pi.on("message_end", (event, ctx) => {
    const record = cache.finish(ctx.model, event.message);
    if (record) pi.appendEntry(CACHE_ENTRY, record);
    footer?.requestRender();
  });
  pi.on("model_select", (_event, ctx) => {
    void usage.poll(ctx);
    footer?.requestRender();
  });
  pi.on("agent_settled", (_event, ctx) => void usage.poll(ctx));
  pi.on("session_shutdown", () => usage.dispose());
}
