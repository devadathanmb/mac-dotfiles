import {
  type ExtensionContext,
  getMarkdownTheme,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Container, Markdown, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import type { Mode } from "./index.ts";
import { choose } from "./prompt.ts";

export const PLAN_TOOL = "present_plan";

/** The system prompt section for plan mode. */
export const PLAN_RULES = `Plan mode is on. Work out how to do the task, and change nothing until the user approves your plan.

- Do not edit files or run commands that change files, Git state, services or other systems. Reading, searching and inspecting Git run freely. The user is asked about every other command, so run one only if the plan depends on its output.
- Read the code that the change touches before you plan. Ask the user about choices that only they can make.
- Then call ${PLAN_TOOL}. If the user only asked a question, answer it without a plan.
- Once the user approves the plan, plan mode is off and these rules no longer apply.`;

const IMPLEMENT = "Yes, and bypass permissions";
const IMPLEMENT_ASKING = "Yes, and ask before risky commands";
const REVISE = "No, keep planning";

const parameters = Type.Object({
  plan: Type.String({
    description:
      "The plan in Markdown: what changes in which files, in order, and how to verify it. Leave out what the user already knows.",
  }),
});

type Outcome = "approved" | "rejected" | "not asked";

const reply = (outcome: Outcome, text: string, terminate = false) => ({
  content: [{ type: "text" as const, text }],
  details: { outcome },
  terminate,
});

/** A tool that shows the user a plan and leaves plan mode once they approve it. */
export function planTool(
  currentMode: () => Mode,
  setMode: (mode: Mode, ctx: ExtensionContext) => void,
): ToolDefinition<typeof parameters, { outcome: Outcome }> {
  return {
    name: PLAN_TOOL,
    label: "Plan",
    description: "Show the user your plan and ask them to approve it. Only for plan mode.",
    parameters,
    exposure: "model-only",
    defaultActive: false,
    executionMode: "sequential",
    async execute(_id, _params, signal, _onUpdate, ctx) {
      if (currentMode() !== "plan")
        return reply("not asked", "Plan mode is off, so the plan needs no approval. Continue.");
      if (!ctx.hasUI)
        return reply(
          "not asked",
          "No user is available to approve the plan. Reply with it and stop.",
        );

      const choice = await choose(
        ctx,
        {
          title: "Implement this plan?",
          color: "accent",
          choices: [
            { label: IMPLEMENT, color: "success" },
            { label: IMPLEMENT_ASKING, color: "success" },
            { label: REVISE, color: "warning" },
          ],
        },
        { signal },
      );
      if (choice === IMPLEMENT || choice === IMPLEMENT_ASKING) {
        setMode(choice === IMPLEMENT ? "bypass" : "ask", ctx);
        return reply("approved", "The user approved the plan. Plan mode is off: implement it now.");
      }
      const feedback =
        choice === REVISE
          ? await ctx.ui.input("What should change?", "Leave empty to reply later", { signal })
          : undefined;
      return feedback?.trim()
        ? reply("rejected", `The user wants changes to the plan: ${feedback.trim()}`)
        : reply("rejected", "The user did not approve the plan. Wait for their reply.", true);
    },
    renderCall({ plan }, theme) {
      const view = new Container();
      view.addChild(new Text(theme.fg("toolTitle", theme.bold("Plan")), 0, 0));
      // The plan is missing while the call starts to stream.
      view.addChild(new Markdown(plan ?? "", 0, 0, getMarkdownTheme()));
      return view;
    },
    renderResult({ details }, { isPartial }, theme) {
      if (isPartial) return new Container();
      const approved = details?.outcome === "approved";
      return new Text(
        theme.fg(approved ? "success" : "muted", approved ? "Approved" : "Not approved"),
        0,
        0,
      );
    },
  };
}
