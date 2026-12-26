import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const GLYPHS = ["·", "✢", "✳", "✶", "✻", "✽", "✻", "✶", "✳", "✢"];

export function formatElapsed(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

/** Show a pulsing glyph and the run's elapsed time while the agent works. */
export function registerWorkingIndicator(pi: ExtensionAPI): void {
  let timer: NodeJS.Timeout | undefined;
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
  };

  // Retries and queued messages start further runs, so the clock runs until the agent settles.
  pi.on("agent_start", (_event, ctx: ExtensionContext) => {
    if (timer) return;
    // Set for each run, because the frames keep the colors of the theme they were made with.
    ctx.ui.setWorkingIndicator({
      frames: GLYPHS.map((glyph) => ctx.ui.theme.fg("accent", glyph)),
      intervalMs: 120,
    });
    const startedAt = Date.now();
    const update = () => {
      const { theme } = ctx.ui;
      const elapsed = theme.fg("dim", `(${formatElapsed(Date.now() - startedAt)})`);
      ctx.ui.setWorkingMessage(`${theme.fg("accent", "Working…")} ${elapsed}`);
    };
    update();
    timer = setInterval(update, 1000);
  });
  pi.on("agent_settled", (_event, ctx) => {
    stop();
    ctx.ui.setWorkingMessage();
  });
  pi.on("session_shutdown", stop);
}
