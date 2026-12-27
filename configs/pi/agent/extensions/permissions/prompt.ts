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
  type Focusable,
  Input,
  type KeybindingsManager,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";

export type Choice = {
  label: string;
  color: ThemeColor;
  /** Asks for a line of text with this hint before the choice is final. */
  feedback?: string;
};
export type Answer = { label: string; feedback: string };
export type Question = {
  title: string;
  color: ThemeColor;
  /** Why Pi asks: what it is about, and what each of those does. */
  reason?: { intro?: string; subjects: { name: string; effect?: string }[] };
  code?: { text: string; language: string };
  choices: Choice[];
};

const CODE_PREVIEW_LINES = 12;

/** A question with the code it is about and a numbered list of answers. */
export class Prompt implements Component, Focusable {
  private readonly question: Question;
  private readonly theme: Theme;
  private readonly keybindings: KeybindingsManager;
  private readonly done: (answer: Answer | undefined) => void;
  /** The text field, while the selected choice asks for feedback. */
  private input: Input | undefined;
  private hasFocus = false;
  private selected = 0;
  private expanded = false;
  private cache: { width: number; lines: string[] } | undefined;

  constructor(
    question: Question,
    theme: Theme,
    keybindings: KeybindingsManager,
    done: (answer: Answer | undefined) => void,
  ) {
    this.question = question;
    this.theme = theme;
    this.keybindings = keybindings;
    this.done = done;
  }

  get focused(): boolean {
    return this.hasFocus;
  }

  /** The text field places the terminal's cursor, which input methods follow. */
  set focused(focused: boolean) {
    this.hasFocus = focused;
    if (this.input) this.input.focused = focused;
    this.invalidate();
  }

  handleInput(data: string): void {
    if (this.input) this.type(this.input, data);
    else this.navigate(data);
    this.invalidate();
  }

  private type(input: Input, data: string): void {
    if (this.keybindings.matches(data, "tui.select.confirm")) this.finish(input.getValue().trim());
    else if (this.keybindings.matches(data, "tui.select.cancel")) this.input = undefined;
    else input.handleInput(data);
  }

  private navigate(data: string): void {
    const { choices } = this.question;
    const pressed = (id: Parameters<KeybindingsManager["matches"]>[1]) =>
      this.keybindings.matches(data, id);
    // Some terminals send plain characters as escape sequences.
    const key = decodePrintableKey(data) ?? data;
    const numbered = /^[1-9]$/.test(key) && Number(key) <= choices.length;
    if (numbered) this.pick(Number(key) - 1);
    else if (pressed("tui.select.confirm")) this.pick(this.selected);
    else if (pressed("tui.select.cancel")) this.done(undefined);
    else if (pressed("app.tools.expand")) this.expanded = !this.expanded;
    else if (pressed("tui.select.up") || key === "k") this.move(-1);
    else if (pressed("tui.select.down") || key === "j") this.move(1);
  }

  private pick(index: number): void {
    this.selected = index;
    const { feedback } = this.question.choices[index]!;
    if (feedback === undefined) return this.finish("");
    const placeholderStyle = (text: string) => this.theme.fg("dim", text);
    this.input = new Input({ placeholder: feedback, placeholderStyle });
    this.input.focused = this.hasFocus;
  }

  private finish(feedback: string): void {
    this.done({ label: this.question.choices[this.selected]!.label, feedback });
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
    const hints = this.input
      ? ["enter send", "esc back"]
      : ["↑↓ or 1-" + choices.length + " choose", "enter confirm", "esc cancel"];
    const subjects = reason?.subjects.map(
      ({ name, effect }) =>
        theme.fg("text", theme.bold(name)) + (effect ? theme.fg("muted", " " + effect) : ""),
    );
    return [
      theme.fg(color, "─".repeat(width)),
      ...text(theme.fg(color, theme.bold(title))),
      ...(reason?.intro ? text(theme.fg("muted", reason.intro)) : []),
      ...(subjects ?? []).flatMap(text),
      "",
      ...(code.length ? [...code, ""] : []),
      ...choices.map((choice, index) => this.drawChoice(choice, index, width)),
      ...(this.input?.render(Math.max(1, width - 7)) ?? []).map((line) =>
        truncateToWidth("      " + line, width, ""),
      ),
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

/** Ask a question and return the answer, or nothing when the user cancels. */
export async function choose(
  ctx: ExtensionContext,
  question: Question,
  { plainTitle = question.title, signal }: { plainTitle?: string; signal?: AbortSignal } = {},
): Promise<Answer | undefined> {
  // Other modes, such as RPC, can only show a plain list.
  if (ctx.mode !== "tui") {
    const labels = question.choices.map(({ label }) => label);
    const label = await ctx.ui.select(plainTitle, labels, { blockedKind: "permission", signal });
    if (label === undefined) return undefined;
    const hint = question.choices.find((choice) => choice.label === label)?.feedback;
    const feedback = hint && (await ctx.ui.input(label, hint, { signal }));
    return { label, feedback: feedback?.trim() ?? "" };
  }
  if (signal?.aborted) return undefined;
  return ctx.ui.custom<Answer | undefined>(
    (_tui, theme, keybindings, done) => {
      const cancel = () => done(undefined);
      signal?.addEventListener("abort", cancel, { once: true });
      const prompt = new Prompt(question, theme, keybindings, done);
      return Object.assign(prompt, { dispose: () => signal?.removeEventListener("abort", cancel) });
    },
    { blocked: { kind: "permission", message: plainTitle } },
  );
}
