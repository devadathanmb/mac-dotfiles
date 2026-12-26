import { type ExtensionAPI, keyText, type Theme, VERSION } from "@earendil-works/pi-coding-agent";
import { Lines } from "./components.ts";

function headerLines(theme: Theme): string[] {
  const hints = ["/ commands", "! shell", "@ files", `${keyText("app.tools.expand")} expand`].join(
    " · ",
  );
  return [
    "",
    ` ${theme.fg("accent", "▀▀█")}   ${theme.bold("Pi")} ${theme.fg("dim", `v${VERSION}`)}`,
    ` ${theme.fg("accent", "█▀ █")}  ${theme.fg("muted", hints)}`,
  ];
}

export function registerHeader(pi: ExtensionAPI): void {
  pi.on("session_start", (_event, ctx) => {
    ctx.ui.setHeader((_tui, theme) => new Lines(() => headerLines(theme), { wrap: false }));
  });
}
