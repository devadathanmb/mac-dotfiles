import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { PLAN_RULES, PLAN_TOOL, planTool } from "./plan.ts";
import { choose } from "./prompt.ts";
import { changesInCommand } from "./readonly.ts";
import { effectOf, risksInCommand } from "./risks.ts";
import { secretInCommand, secretInPath } from "./secrets.ts";

const MODES = ["bypass", "ask", "plan"] as const;
export type Mode = (typeof MODES)[number];

const isMode = (value: unknown): value is Mode => MODES.includes(value as Mode);

// The environment keeps the mode across /new and /reload, and passes it to nested Pi processes.
const MODE_VARIABLE = "PI_PERMISSION_MODE";
const PREVIOUS_MODE_VARIABLE = "PI_PERMISSION_MODE_BEFORE_PLAN";
const readMode = (variable: string): Mode => {
  const mode = process.env[variable];
  return isMode(mode) ? mode : "bypass";
};
const currentMode = () => readMode(MODE_VARIABLE);

const ALLOW_ONCE = "Allow once";
const ALLOW_SESSION = "Allow for this session";
const DENY = "Deny";
const DENY_WITH_REASON = "Deny and say why";

const SHELL_TOOLS = ["bash", "powershell"];

/** Show characters that could disguise a command in the prompt: controls and text direction marks. */
const revealed = (text: string) =>
  text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "\ufffd");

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
  const labels: Record<Mode, string> = {
    bypass: theme.fg("error", "⏵⏵ bypass permissions on"),
    ask: theme.fg("success", "⏵ ask permissions on"),
    plan: theme.fg("accent", "⏸ plan mode on"),
  };
  ctx.ui.setStatus(
    "permissions",
    labels[currentMode()] + theme.fg("dim", " (ctrl+alt+g to cycle)"),
  );
}

export default function (pi: ExtensionAPI) {
  const allowed = new Set<string>();

  /** Show the mode, and offer the plan tool only while it is of use. */
  function applyMode(ctx: ExtensionContext): void {
    showMode(ctx);
    const active = pi.getActiveTools();
    const planning = currentMode() === "plan";
    if (active.includes(PLAN_TOOL) === planning) return;
    pi.setActiveTools(
      planning ? [...active, PLAN_TOOL] : active.filter((name) => name !== PLAN_TOOL),
    );
  }

  function setMode(mode: Mode, ctx: ExtensionContext): void {
    const previous = currentMode();
    if (mode === "plan" && previous !== "plan") process.env[PREVIOUS_MODE_VARIABLE] = previous;
    process.env[MODE_VARIABLE] = mode;
    applyMode(ctx);
  }

  const cycleMode = (ctx: ExtensionContext) =>
    setMode(MODES[(MODES.indexOf(currentMode()) + 1) % MODES.length]!, ctx);

  /** What the mode wants the user to approve about a call, if anything. */
  function concernsOf(toolName: string, input: Record<string, unknown>): string[] {
    const mode = currentMode();
    if (mode === "bypass") return [];
    if (toolName === "bash") {
      const command = String(input.command ?? "");
      return mode === "plan" ? changesInCommand(command) : risksInCommand(command);
    }
    if (mode === "ask") return [];
    if (SHELL_TOOLS.includes(toolName)) return [toolName];
    if (!toolName.startsWith("mcp__")) return [];
    const tool = pi.getAllTools().find(({ name }) => name === toolName);
    return tool?.annotations?.readOnlyHint ? [] : [toolName];
  }

  pi.registerFlag("plan", { description: "Start in plan mode", type: "boolean", default: false });
  pi.registerTool(planTool(currentMode, setMode));
  pi.registerShortcut("ctrl+alt+g", {
    description: "Cycle permission modes: bypass, ask, plan",
    handler: cycleMode,
  });
  pi.registerCommand("permissions", {
    description: "Switch the permission mode; secrets stay blocked in all of them",
    getArgumentCompletions: (prefix) =>
      MODES.filter((mode) => mode.startsWith(prefix)).map((mode) => ({ value: mode, label: mode })),
    handler: async (args, ctx) => {
      const mode = args.trim();
      if (!mode) cycleMode(ctx);
      else if (isMode(mode)) setMode(mode, ctx);
      else ctx.ui.notify(`Unknown mode "${mode}". Use ${MODES.join(", ")}.`, "warning");
    },
  });
  pi.registerCommand("plan", {
    description: "Plan a task before changing anything, or leave plan mode",
    handler: async (args, ctx) => {
      const task = args.trim();
      if (task) {
        setMode("plan", ctx);
        pi.sendUserMessage(task, ctx.isIdle() ? undefined : { deliverAs: "followUp" });
      } else setMode(currentMode() === "plan" ? readMode(PREVIOUS_MODE_VARIABLE) : "plan", ctx);
    },
  });

  pi.on("session_start", (event, ctx) => {
    if (event.reason === "startup" && pi.getFlag("plan")) setMode("plan", ctx);
    else applyMode(ctx);
  });
  // The label keeps the colors of the theme it was made with.
  pi.on("agent_start", (_event, ctx) => showMode(ctx));
  pi.on("before_agent_start", ({ systemPromptOptions }) => {
    if (currentMode() !== "plan") return;
    systemPromptOptions.sections = { ...systemPromptOptions.sections, plan_mode: PLAN_RULES };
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

    const mode = currentMode();
    if (mode === "plan" && (event.toolName === "edit" || event.toolName === "write")) {
      return {
        block: true,
        reason: `Plan mode is on, so files cannot be changed. Call ${PLAN_TOOL} and wait for the user's approval.`,
      };
    }

    // An approval in one mode says nothing about the other.
    const key = (concern: string) => `${mode}:${concern}`;
    const concerns = concernsOf(event.toolName, input).filter((name) => !allowed.has(key(name)));
    if (!concerns.length) return;
    const summary = concerns.join(" and ");
    if (!ctx.hasUI)
      return {
        block: true,
        reason: `${summary} needs the user's approval, and no user is available to ask.`,
      };

    const planning = mode === "plan";
    const isCommand = typeof input.command === "string";
    const detail = revealed(String(input.command ?? JSON.stringify(input, null, 2)));
    const answer = await choose(
      ctx,
      {
        title: isCommand ? "Run this command?" : "Use this tool?",
        color: "warning",
        reason: {
          intro: planning ? "Plan mode is read-only, and this may change something:" : undefined,
          subjects: concerns.map((name) => ({ name, effect: effectOf(name) })),
        },
        code: { text: detail, language: isCommand ? "bash" : "json" },
        choices: [
          { label: ALLOW_ONCE, color: "success" },
          { label: ALLOW_SESSION, color: "success" },
          { label: DENY, color: "error" },
          { label: DENY_WITH_REASON, color: "error", feedback: "What should Pi do instead?" },
        ],
      },
      {
        plainTitle: `${planning ? "Plan mode is read-only. Allow" : "Allow"} ${summary}?\n\n${detail}`,
      },
    );
    if (answer?.label === ALLOW_SESSION) for (const name of concerns) allowed.add(key(name));
    if (answer?.label === ALLOW_ONCE || answer?.label === ALLOW_SESSION) return;
    const said = answer?.feedback ? ` They said: ${answer.feedback}` : "";
    return { block: true, reason: `The user denied ${summary}.${said}` };
  });
}
