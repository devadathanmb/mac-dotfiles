import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Lines } from "./components.ts";

const GLYPHS = ["·", "✢", "✳", "✶", "✻", "✽", "✻", "✶", "✳", "✢"];
const CHARS_PER_TOKEN = 4;
const LONG_THINKING_MS = 30_000;
const LONG_RUN_MS = 30_000;
const DURATION_ENTRY = "ui-run-duration";

export function formatElapsed(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
export const formatTokens = (count: number) => compact.format(count).toLowerCase();

/**
 * Show a pulsing glyph, and the run's time, output tokens and thinking, while the agent works.
 * The clock stops while a prompt waits for the user.
 * Longer runs leave their duration in the transcript.
 */
export function registerWorkingIndicator(pi: ExtensionAPI): void {
  let timer: NodeJS.Timeout | undefined;
  let update = () => {};
  let startedAt = 0;
  let waitedMs = 0;
  let waitingSince: number | undefined;
  let finishedTokens = 0;
  let streamedChars = 0;
  let thinkingSince: number | undefined;
  let thoughtMs = 0;

  const elapsed = () => (waitingSince ?? Date.now()) - startedAt - waitedMs;
  const showGlyph = ({ ui }: ExtensionContext) =>
    ui.setWorkingIndicator(
      waitingSince === undefined
        ? { frames: GLYPHS.map((glyph) => ui.theme.fg("accent", glyph)), intervalMs: 120 }
        : { frames: [ui.theme.fg("warning", "●")] },
    );
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
  };
  const stopThinking = () => {
    if (thinkingSince === undefined) return;
    thoughtMs = Date.now() - thinkingSince;
    thinkingSince = undefined;
  };
  const thinkingStatus = () => {
    if (thinkingSince === undefined)
      return thoughtMs >= 1000 ? `thought for ${formatElapsed(thoughtMs)}` : "";
    const level = pi.getThinkingLevel();
    const still = Date.now() - thinkingSince >= LONG_THINKING_MS ? "still " : "";
    return `${still}thinking${level === "off" ? "" : ` with ${level} effort`}`;
  };

  // Retries and queued messages start further runs, so the clock runs until the agent settles.
  pi.on("agent_start", (_event, ctx: ExtensionContext) => {
    if (timer) return;
    finishedTokens = streamedChars = thoughtMs = waitedMs = 0;
    thinkingSince = waitingSince = undefined;
    // Set for each run, because the frames keep the colors of the theme they were made with.
    showGlyph(ctx);
    startedAt = Date.now();
    let shown = "";
    update = () => {
      const { theme } = ctx.ui;
      const tokens = finishedTokens + Math.round(streamedChars / CHARS_PER_TOKEN);
      const thinking = thinkingStatus();
      const parts = [theme.fg("dim", formatElapsed(elapsed()))];
      if (tokens) parts.push(theme.fg("dim", `↓ ${formatTokens(tokens)} tokens`));
      // Tool output is the shade between dim and plain text in most themes.
      if (thinking)
        parts.push(theme.fg(thinkingSince === undefined ? "dim" : "toolOutput", thinking));
      const details =
        theme.fg("dim", "(") + parts.join(theme.fg("dim", " · ")) + theme.fg("dim", ")");
      const status =
        waitingSince === undefined
          ? theme.fg("accent", "Working…")
          : theme.fg("warning", "Waiting for you");
      const message = `${status} ${details}`;
      if (message !== shown) ctx.ui.setWorkingMessage(message);
      shown = message;
    };
    update();
    timer = setInterval(update, 250);
  });
  pi.on("ui_prompt_start", (_event, ctx) => {
    if (!timer) return;
    waitingSince ??= Date.now();
    showGlyph(ctx);
    update();
  });
  pi.on("ui_prompt_end", (_event, ctx) => {
    if (!timer || waitingSince === undefined) return;
    waitedMs += Date.now() - waitingSince;
    waitingSince = undefined;
    showGlyph(ctx);
    update();
  });
  pi.on("message_start", ({ message }) => {
    if (message.role !== "assistant") return;
    streamedChars = thoughtMs = 0;
    thinkingSince = undefined;
  });
  pi.on("message_update", ({ assistantMessageEvent: event }) => {
    if ("delta" in event) streamedChars += event.delta.length;
    // Some models think in several blocks; they count as one until text or a tool call follows.
    if (event.type === "thinking_start") thinkingSince ??= Date.now();
    else if (event.type === "text_start" || event.type === "toolcall_start") stopThinking();
  });
  pi.on("message_end", ({ message }) => {
    if (message.role !== "assistant") return;
    stopThinking();
    // Many providers report usage only now, so the count is an estimate until here.
    finishedTokens += message.usage?.output || Math.round(streamedChars / CHARS_PER_TOKEN);
    streamedChars = 0;
  });
  pi.on("agent_settled", ({ aborted }, ctx) => {
    if (!timer) return;
    stop();
    ctx.ui.setWorkingMessage();
    const ms = elapsed();
    if (ctx.hasUI && !aborted && ms >= LONG_RUN_MS) pi.appendEntry(DURATION_ENTRY, { ms });
  });
  // Custom entries are saved with the session but never sent to the model.
  pi.registerEntryRenderer<{ ms?: number }>(DURATION_ENTRY, ({ data }, _options, theme) => {
    if (typeof data?.ms !== "number") return undefined;
    const line = theme.fg("dim", ` ✻ Worked for ${formatElapsed(data.ms)}`);
    return new Lines([line], { wrap: false });
  });
  pi.on("session_shutdown", stop);
}
