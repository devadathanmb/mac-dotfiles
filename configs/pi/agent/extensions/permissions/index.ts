import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { risksInCommand } from "./risks.ts";
import { secretInCommand, secretInPath } from "./secrets.ts";

type Mode = "ask" | "bypass";

// The environment keeps the mode across /new and /reload, and passes it to nested Pi processes.
const MODE_VARIABLE = "PI_PERMISSION_MODE";
const currentMode = (): Mode => (process.env[MODE_VARIABLE] === "ask" ? "ask" : "bypass");

const ALLOW_ONCE = "Allow once";
const ALLOW_SESSION = "Allow for this session";
const DENY = "Deny";

function findSecret(
  input: Record<string, unknown>,
  toolName: string,
  cwd: string,
): string | undefined {
  if (toolName === "bash") return secretInCommand(String(input.command ?? ""), cwd);
  const path = input.path ?? input.file_path;
  return typeof path === "string" ? secretInPath(path, cwd) : undefined;
}

function showMode(ctx: ExtensionContext): void {
  const { theme } = ctx.ui;
  const label =
    currentMode() === "bypass"
      ? theme.fg("error", "⏵⏵ bypass permissions on")
      : theme.fg("success", "⏵ ask permissions on");
  ctx.ui.setStatus("permissions", label + theme.fg("dim", " (ctrl+alt+g to toggle)"));
}

function toggleMode(ctx: ExtensionContext): void {
  process.env[MODE_VARIABLE] = currentMode() === "bypass" ? "ask" : "bypass";
  showMode(ctx);
}

export default function (pi: ExtensionAPI) {
  const allowedRisks = new Set<string>();

  pi.on("session_start", (_event, ctx) => showMode(ctx));
  pi.registerShortcut("ctrl+alt+g", {
    description: "Toggle permission prompts",
    handler: toggleMode,
  });
  pi.registerCommand("permissions", {
    description: "Toggle permission prompts; secrets stay blocked in both modes",
    handler: async (_args, ctx) => toggleMode(ctx),
  });

  pi.on("tool_call", async (event, ctx) => {
    const input = event.input as Record<string, unknown>;
    const secret = findSecret(input, event.toolName, ctx.cwd);
    if (secret) {
      return {
        block: true,
        reason: `Access to ${secret} is denied by the user's permission rules. Do not work around this; ask the user if you need it.`,
      };
    }

    if (event.toolName !== "bash" || currentMode() === "bypass") return;
    const command = String(input.command ?? "");
    const risks = risksInCommand(command).filter((risk) => !allowedRisks.has(risk));
    if (!risks.length) return;
    const risk = risks.join(" and ");
    if (!ctx.hasUI)
      return {
        block: true,
        reason: `${risk} needs the user's approval, and no user is available to ask.`,
      };

    const choice = await ctx.ui.select(
      `Allow ${risk}?\n\n${command}`,
      [ALLOW_ONCE, ALLOW_SESSION, DENY],
      { blockedKind: "permission" },
    );
    if (choice === ALLOW_SESSION) for (const name of risks) allowedRisks.add(name);
    if (choice !== ALLOW_ONCE && choice !== ALLOW_SESSION)
      return { block: true, reason: `The user denied ${risk}.` };
  });
}
