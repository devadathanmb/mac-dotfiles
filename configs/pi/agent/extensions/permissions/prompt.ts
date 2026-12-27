import {
  type ExtensionContext,
  highlightCode,
  keyText,
  type Theme,
  type ThemeColor,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  decodePrintableKey,
  type KeybindingsManager,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";

export type Choice = { label: string; color: ThemeColor };
export type Question = {
  title: string;
  color: ThemeColor;
  /** Why Pi asks, with the part that matters most last. */
  reason?: { text: string; subject: string };
  code?: { text: string; language: string };
  choices: Choice[];
};

const CODE_PREVIEW_LINES = 12;

/** A question with the code it is about and a numbered list of answers. */
export class Prompt implements Component {
  private readonly question: Question;
  private readonly theme: Theme;
  private readonly keybindings: KeybindingsManager;
  private readonly done: (label: string | undefined) => void;
  private selected = 0;
  private expanded = false;
  private cache: { width: number; lines: string[] } | undefined;

  constructor(
    question: Question,
    theme: Theme,
    keybindings: KeybindingsManager,
    done: (label: string | undefined) => void,
  ) {
    this.question = question;
    this.theme = theme;
    this.keybindings = keybindings;
    this.done = done;
  }

  handleInput(data: string): void {
    const { choices } = this.question;
    const pressed = (id: Parameters<KeybindingsManager["matches"]>[1]) =>
      this.keybindings.matches(data, id);
    // Some terminals send plain characters as escape sequences.
    const key = decodePrintableKey(data) ?? data;
    const numbered = /^[1-9]$/.test(key) ? choices[Number(key) - 1] : undefined;
    if (numbered) this.done(numbered.label);
    else if (pressed("tui.select.confirm")) this.done(choices[this.selected]!.label);
    else if (pressed("tui.select.cancel")) this.done(undefined);
    else if (pressed("app.tools.expand")) this.expanded = !this.expanded;
    else if (pressed("tui.select.up") || key === "k") this.move(-1);
    else if (pressed("tui.select.down") || key === "j") this.move(1);
    this.invalidate();
  }

  render(width: number): string[] {
    if (this.cache?.width !== width) this.cache = { width, lines: this.draw(width) };
    return this.cache.lines;
  }

  invalidate(): void {
    this.cache = undefined;
  }

  private move(step: number): void {
    const { length } = this.question.choices;
    this.selected = (this.selected + step + length) % length;
  }

  private draw(width: number): string[] {
    const { theme } = this;
    const { title, color, reason, choices } = this.question;
    const inner = Math.max(1, width - 2);
    const text = (line: string) => wrapTextWithAnsi(line, inner).map((part) => " " + part);
    const code = this.drawCode(width);
    const hints = ["↑↓ or 1-" + choices.length + " choose", "enter confirm", "esc cancel"];
    return [
      theme.fg(color, "─".repeat(width)),
      ...text(theme.fg(color, theme.bold(title))),
      ...(reason
        ? text(theme.fg("muted", reason.text + " ") + theme.fg("text", theme.bold(reason.subject)))
        : []),
      "",
      ...(code.length ? [...code, ""] : []),
      ...choices.map((choice, index) => this.drawChoice(choice, index, width)),
      "",
      ...text(theme.fg("dim", hints.join(" · "))),
      theme.fg("border", "─".repeat(width)),
    ];
  }

  private drawChoice({ label, color }: Choice, index: number, width: number): string {
    const { theme } = this;
    const number = index + 1 + ". ";
    const line =
      index === this.selected
        ? theme.fg(color, "❯ " + number + theme.bold(label))
        : "  " + theme.fg("dim", number) + theme.fg("text", label);
    return truncateToWidth(" " + line, width, "…");
  }

  /** The code on a panel. A long one is cut, and says so, until it is expanded. */
  private drawCode(width: number): string[] {
    const { theme } = this;
    const { code } = this.question;
    if (!code) return [];
    const wrapped = highlightCode(code.text.replaceAll("\t", "   "), code.language).flatMap(
      (line) => wrapTextWithAnsi(line, Math.max(1, width - 4)),
    );
    const hidden = this.expanded ? 0 : wrapped.length - CODE_PREVIEW_LINES;
    const lines = hidden > 1 ? wrapped.slice(0, CODE_PREVIEW_LINES) : wrapped;
    if (hidden > 1)
      lines.push(
        theme.fg(
          "warning",
          "… " + hidden + " more lines, " + keyText("app.tools.expand") + " to show",
        ),
      );
    return ["", ...lines, ""].map((line) => {
      const padded = truncateToWidth("  " + line, width, "");
      const fill = " ".repeat(Math.max(0, width - visibleWidth(padded)));
      return theme.bg("toolPendingBg", padded + fill);
    });
  }
}

/** Ask a question and return the label of the answer, or nothing when the user cancels. */
export function choose(
  ctx: ExtensionContext,
  question: Question,
  { plainTitle = question.title, signal }: { plainTitle?: string; signal?: AbortSignal } = {},
): Promise<string | undefined> {
  // Other modes, such as RPC, can only show a plain list.
  if (ctx.mode !== "tui") {
    const labels = question.choices.map(({ label }) => label);
    return ctx.ui.select(plainTitle, labels, { blockedKind: "permission", signal });
  }
  if (signal?.aborted) return Promise.resolve(undefined);
  return ctx.ui.custom<string | undefined>(
    (_tui, theme, keybindings, done) => {
      const cancel = () => done(undefined);
      signal?.addEventListener("abort", cancel, { once: true });
      const prompt = new Prompt(question, theme, keybindings, done);
      return Object.assign(prompt, { dispose: () => signal?.removeEventListener("abort", cancel) });
    },
    { blocked: { kind: "permission", message: plainTitle } },
  );
}
