import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerCommands } from "./commands.ts";
import { Footer } from "./footer.ts";
import { UsageMonitor } from "./usage.ts";

export default function (pi: ExtensionAPI) {
  let footer: Footer | undefined;
  const usage = new UsageMonitor(() => footer?.requestRender());
  registerCommands(pi, usage);

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    ctx.ui.setFooter((tui, theme, data) => (footer = new Footer(pi, ctx, tui, theme, data, usage)));
  });
  pi.on("after_provider_response", (event, ctx) => usage.observeHeaders(ctx.model, event.headers));
  pi.on("provider_stream_event", (event, ctx) => usage.observeStream(ctx.model, event.data));
  pi.on("message_end", () => footer?.requestRender());
  pi.on("model_select", () => footer?.refresh());
  // The tools of a turn may have changed files or the branch.
  pi.on("turn_end", () => footer?.refresh());
  pi.on("agent_settled", () => footer?.refresh());
  pi.on("session_shutdown", () => usage.dispose());
}
