import type { Theme, ToolRenderers } from "@earendil-works/pi-coding-agent";
import { type Component, Container } from "@earendil-works/pi-tui";
import { Lines, Marked } from "./components.ts";
import { type Presenter, presenters, type Result, type View } from "./tools.ts";

type RenderCall = NonNullable<ToolRenderers["renderCall"]>;
type Context = Parameters<RenderCall>[2];

const SLOW_CALL_MS = 1000;

function callMarker(theme: Theme, { isPartial, isError, outputPad }: Context): string {
  const color = isPartial ? "muted" : isError ? "error" : "success";
  return " ".repeat(outputPad) + theme.fg(color, "●") + " ";
}

const resultMarker = (theme: Theme, { outputPad }: Context) =>
  " ".repeat(outputPad + 2) + theme.fg("dim", "⎿") + "  ";

function viewOf(theme: Theme, context: Context): View {
  const { args, cwd, expanded, isPartial, isError } = context;
  return {
    args: (args ?? {}) as View["args"],
    cwd,
    theme,
    expanded,
    isPartial,
    isError,
    expandKey: context.keyText("app.tools.expand"),
  };
}

function header(presenter: Presenter, theme: Theme, context: Context): Component {
  const view = viewOf(theme, context);
  const title = theme.fg("toolTitle", theme.bold(presenter.title(view)));
  const detail = presenter.detail(view);
  // Commands can span lines, and each line needs its own color codes.
  const lines = detail
    ? `(${detail})`.split("\n").map((line) => theme.fg("toolOutput", line))
    : [""];
  const duration = context.durationMs ?? 0;
  const notes = [
    presenter.note?.(view),
    duration >= SLOW_CALL_MS && `${(duration / 1000).toFixed(1)}s`,
  ].filter(Boolean);
  lines[0] = title + lines[0];
  if (notes.length) lines.push(lines.pop() + theme.fg("dim", ` ${notes.join(" · ")}`));
  return new Lines(lines, { wrap: context.expanded });
}

/** The wrapped renderer reuses the component it returned last time, so hide our frame and our own lines. */
function unwrapped(context: Context): Context {
  const child = context.lastComponent instanceof Marked ? context.lastComponent.child : undefined;
  return { ...context, lastComponent: child instanceof Lines ? undefined : child };
}

/**
 * Draw a tool as a flat "● Title(detail)" row with its result under "⎿".
 * Tools without a presenter keep their own renderers inside the same frame.
 */
export function toolRow(
  toolName: string,
  base: ToolRenderers | undefined,
): ToolRenderers | undefined {
  const presenter = presenters[toolName];
  if (!presenter && (!base?.renderCall || base.renderShell === "self")) return base;

  // Expanded scripts are shown in full by Pi's own highlighted view.
  const usesPresenter = (context: Context) =>
    presenter !== undefined && !(toolName === "codemode" && context.expanded && base);
  return {
    renderShell: "self",
    renderCall(args, theme, context) {
      const child = usesPresenter(context)
        ? header(presenter!, theme, context)
        : base!.renderCall!(args, theme, unwrapped(context));
      return new Marked(callMarker(theme, context), child);
    },
    renderResult(result, options, theme, context) {
      if (usesPresenter(context)) {
        const lines = presenter!.body(result as Result, viewOf(theme, context));
        return new Marked(
          resultMarker(theme, context),
          new Lines(lines, { wrap: context.expanded }),
        );
      }
      const child =
        base?.renderResult?.(result, options, theme, unwrapped(context)) ?? new Container();
      return new Marked(resultMarker(theme, context), child);
    },
  };
}
