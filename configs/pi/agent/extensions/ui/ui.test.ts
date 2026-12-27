import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { parseColor, visibleWidth } from "@earendil-works/pi-tui";
import { Lines, Marked } from "./components.ts";
import { changedWords, diffLines } from "./diff.ts";
import { PromptEditor } from "./editor.ts";
import { toolRow } from "./rows.ts";
import { mainArgument, presenters } from "./tools.ts";
import { formatElapsed, formatTokens, registerWorkingIndicator } from "./working.ts";

const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text } as never;
const long = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join("\n");

type Call = {
  args: Record<string, unknown>;
  output?: string;
  details?: unknown;
  width?: number;
  [context: string]: unknown;
};

function draw(
  tool: string,
  { args, output = "", details, width = 60, ...overrides }: Call,
): string[] {
  const context = {
    args,
    cwd: "/work",
    expanded: false,
    isPartial: false,
    isError: false,
    outputPad: 1,
    state: {},
    keyText: () => "ctrl+o",
    ...overrides,
  } as never;
  const row = toolRow(tool, undefined)!;
  const result = { content: [{ type: "text", text: output }], details } as never;
  const lines = [
    row.renderCall!(args, theme, context),
    row.renderResult!(result, {} as never, theme, context),
  ].flatMap((part) => part.render(width));
  for (const line of lines) assert.ok(visibleWidth(line) <= width, line);
  return lines.map((line) => line.replace(/\x1b\]8;;.*?(?:\x1b\\|\x07)/g, "").trimEnd());
}

test("bash previews its first lines and counts the rest", () => {
  assert.deepEqual(draw("bash", { args: { command: "make" }, output: long }), [
    " ● Bash(make)",
    "   ⎿  line 1",
    "      line 2",
    "      line 3",
    "      line 4",
    "      … +36 lines (ctrl+o to expand)",
  ]);
});

test("failures and running commands keep the last lines", () => {
  for (const state of [{ isError: true }, { isPartial: true }]) {
    assert.equal(
      draw("bash", { args: { command: "make" }, output: long, ...state }).at(-1),
      "      line 40",
    );
  }
});

test("a single line is never hidden", () => {
  assert.equal(draw("bash", { args: { command: "x" }, output: "1\n2\n3\n4\n5" }).at(-1), "      5");
});

test("multi-line commands collapse to one line and expand in full", () => {
  const args = { command: "echo a\necho b\nsleep 3" };
  assert.equal(draw("bash", { args, durationMs: 3000 })[0], " ● Bash(echo a) +2 lines · 3.0s");
  assert.deepEqual(draw("bash", { args, expanded: true }).slice(0, 3), [
    " ● Bash(echo a",
    "   echo b",
    "   sleep 3)",
  ]);
});

test("file tools summarize, with paths relative to the session", () => {
  assert.deepEqual(
    draw("read", { args: { path: "/work/src/a.xyz", offset: 5, limit: 2 }, output: "a\nb" }),
    [" ● Read(src/a.xyz:5-6)", "   ⎿  Read 2 lines"],
  );
  assert.deepEqual(
    draw("read", { args: { path: "/x/research/SKILL.md" }, output: "a" })[0],
    " ● Skill(research)",
  );
  assert.deepEqual(draw("write", { args: { path: "a.xyz", content: "a\n" }, output: "ok" }), [
    " ● Write(a.xyz)",
    "   ⎿  Wrote 1 line",
    "      1 a",
  ]);
  assert.equal(
    draw("read", { args: { path: "gone" }, output: "ENOENT", isError: true })[1],
    "   ⎿  ENOENT",
  );
});

test("written files show their first lines, numbered", () => {
  const write = (content: string, state = {}) =>
    draw("write", { args: { path: "a.xyz", content }, output: "ok", ...state }).slice(1);
  const lines = write("a\n".repeat(9) + "\n".repeat(20) + "end");
  assert.equal(lines[0], "   ⎿  Wrote 30 lines");
  assert.equal(lines[1], "       1 a");
  assert.deepEqual(lines.slice(-2), ["      10", "      … +20 lines (ctrl+o to expand)"]);
  assert.equal(write("a\n".repeat(11)).at(-1), "      11 a");
  assert.equal(write("a\n".repeat(30), { expanded: true }).at(-1), "      30 a");
  assert.deepEqual(write(""), ["   ⎿  Wrote an empty file"]);
  assert.deepEqual(write("a", { isError: true }), ["   ⎿  ok"]);
});

test("only the last line of a failure is red", () => {
  const colors = { fg: (color: string, text: string) => `<${color}>${text}` };
  const paint = (output: string, isError: boolean) =>
    presenters.bash!.body({ content: [{ type: "text", text: output }] }, {
      args: {},
      theme: colors,
      isError,
    } as never);
  assert.deepEqual(paint("log\n\nCommand exited with code 1", true), [
    "<toolOutput>log",
    "<error>Command exited with code 1",
  ]);
  assert.deepEqual(paint("(no output)", false), ["<dim>(no output)"]);
});

test("codemode lists nested calls and hides its header", () => {
  const calls = [
    { name: "bash", args: '{"command":"git \\"x\\" --sh', status: "ok" },
    { name: "read", args: '{"path":"a.ts"}', status: "error" },
  ];
  const output = "Script completed\nWall time 0.1 seconds\nOutput:\n";
  assert.deepEqual(draw("codemode", { args: { code: "x" }, output, details: { calls } }), [
    " ● Codemode",
    '   ⎿  ✓ bash git "x" --sh',
    "      ✗ read a.ts",
  ]);
});

test("malformed arguments and output cannot break a row", () => {
  for (const tool of ["bash", "read", "write", "edit", "codemode", "grep", "find", "ls"]) {
    for (const args of [undefined, {}, { command: 1, path: null, content: [], pattern: {} }])
      draw(tool, { args: args as never });
  }
  const [, line] = draw("bash", { args: { command: "x" }, output: "\x1b[2J\x1b[31mred\rover\x07" });
  assert.equal(line, "   ⎿  redover");
  const [title] = draw("grep", { args: { pattern: "a\n\x1b[2Jb", path: "c\r\td" } });
  assert.equal(title, " ● Grep(a b in c   d)");
  for (let width = 12; width < 40; width++)
    draw("bash", {
      args: { command: "模型 😀 ".repeat(20) },
      output: "模型 😀 ".repeat(20),
      width,
    });
});

test("tools without a presenter keep their renderer inside the frame", () => {
  const seen: unknown[] = [];
  const base = {
    renderCall: (
      _args: unknown,
      _theme: unknown,
      { lastComponent }: { lastComponent: unknown },
    ) => (seen.push(lastComponent), new Lines(["", "custom"], { wrap: true })),
  } as never;
  const context = { args: {}, outputPad: 0, isPartial: true } as Record<string, unknown>;
  const first = toolRow("other", base)!.renderCall!({}, theme, context as never);
  assert.deepEqual(first.render(20), ["● custom"]);
  assert.equal(toolRow("other", undefined), undefined);
  const selfFramed = { ...(base as object), renderShell: "self" } as never;
  assert.equal(toolRow("other", selfFramed), selfFramed);
});

test("backgrounds fill the width, also behind wrapped lines", () => {
  const line = { text: "one two", background: (text: string) => `[${text}]` };
  assert.deepEqual(new Lines([line, "x"], { wrap: true }).render(5), [
    "[one][  ]",
    "[two][  ]",
    "x",
  ]);
  assert.deepEqual(new Lines([line], { wrap: false }).render(9), ["[one two][  ]"]);
});

test("diffs have syntax colors, tinted lines and marked words", () => {
  initTheme("dark");
  const color = parseColor("#808080");
  const diffTheme = {
    fg: (name: string, text: string) => "<" + name + ">" + text,
    bg: (name: string, text: string) => (text ? "[" + name + "]" + text : ""),
    getBgAnsi: () => "\x1b[48;5;1m",
    getColorMode: () => "256color",
    colors: {
      toolSuccessBg: color,
      toolErrorBg: color,
      toolDiffAdded: color,
      toolDiffRemoved: color,
    },
  } as never;
  const diff = ["    ...", " 7 let a = 1", "-8 say(hi)", "+8 say(bye)", "+9 "].join("\n");
  const paint = (path: string) =>
    new Lines(diffLines(diff, path, diffTheme), { wrap: false }).render(60);
  const visible = (lines: readonly string[]) =>
    lines.map((line) => stripVTControlCharacters(line).replace(/(\[\w+\])? *$/, ""));
  const lines = paint("a.swift");
  assert.deepEqual(visible(lines), [
    "<toolDiffContext>    ...",
    "<toolDiffContext> 7 let a = 1",
    "[toolErrorBg]<toolDiffRemoved>-8 say(hi)",
    "[toolSuccessBg]<toolDiffAdded>+8 say(bye)",
    "[toolSuccessBg]<toolDiffAdded>+9 ",
  ]);
  assert.match(lines[1]!, /\x1b\[38;[\d;]+mlet\x1b\[39m/);
  assert.match(lines[3]!, /\x1b\[48;5;\d+mbye\x1b\[48;5;1m/);
});

test("diffs mark the words that changed, unless the line was rewritten", () => {
  const changed = (before: string, after: string) =>
    changedWords(before, after).map((ranges, side) =>
      ranges.map(({ start, end }) => [before, after][side]!.slice(start, end)),
    );
  assert.deepEqual(changed("  )", "  ) { EmptyView() }"), [[], ["{ EmptyView() }"]]);
  assert.deepEqual(changed("let a = foo(1)", "let b = foo(2)"), [
    ["a", "1"],
    ["b", "2"],
  ]);
  assert.deepEqual(changed("x", "  x"), [[], ["  "]]);
  assert.deepEqual(changed("return cached", "throw new Error(message)"), [[], []]);
});

test("the prompt sits in the editor's padding", () => {
  const plain = (text: string) => text;
  const tui = { requestRender() {}, terminal: { rows: 40 } } as never;
  const editor = new PromptEditor(
    tui,
    { borderColor: plain, selectList: {} } as never,
    {} as never,
  );
  editor.setPaddingX(0);
  editor.setText("first\nsecond");
  const [, first, second] = editor.render(20);
  assert.match(first!, /^❯ first +$/);
  assert.match(second!, /^ {2}second/);
  for (let width = 3; width <= 8; width++) {
    for (const line of editor.render(width)) assert.ok(visibleWidth(line) <= width);
  }
});

test("lines made by a function follow the theme", () => {
  let color = "blue";
  const lines = new Lines(() => [color], { wrap: false });
  assert.deepEqual(lines.render(10), ["blue"]);
  color = "orange";
  assert.deepEqual(lines.render(10), ["blue"]);
  lines.invalidate();
  assert.deepEqual(lines.render(10), ["orange"]);
});

test("unchanged rows return the same array", () => {
  const row = new Marked("● ", new Lines(["a"], { wrap: true }));
  assert.equal(row.render(20), row.render(20));
});

test("the working message shows time, tokens and thinking", () => {
  mock.timers.enable({ apis: ["Date", "setInterval"] });
  try {
    const handlers: Record<string, (event: unknown, ctx: unknown) => void> = {};
    let shown: string | undefined;
    const entries: unknown[] = [];
    let renderEntry: ((entry: object, options: object, colors: unknown) => Lines) | undefined;
    const ui = {
      theme,
      setWorkingIndicator() {},
      setWorkingMessage: (message?: string) => (shown = message),
    };
    registerWorkingIndicator({
      on: (name: string, handler: (typeof handlers)[string]) => (handlers[name] = handler),
      getThinkingLevel: () => "high",
      appendEntry: (_type: string, data: unknown) => entries.push(data),
      registerEntryRenderer: (_type: string, renderer: typeof renderEntry) =>
        (renderEntry = renderer),
    } as never);
    const emit = (name: string, event: object = {}) => handlers[name]!(event, { ui, hasUI: true });
    const stream = (event: object) => emit("message_update", { assistantMessageEvent: event });
    const after = (ms: number) => (mock.timers.tick(ms), shown);
    const message = { role: "assistant", usage: { output: 10_500 } };

    emit("agent_start");
    assert.equal(shown, "Working… (0s)");
    emit("message_start", { message });
    stream({ type: "thinking_start" });
    stream({ type: "thinking_delta", delta: "x".repeat(400) });
    assert.equal(after(1000), "Working… (1s · ↓ 100 tokens · thinking with high effort)");
    stream({ type: "thinking_end" });
    stream({ type: "thinking_start" });
    assert.equal(after(30_000), "Working… (31s · ↓ 100 tokens · still thinking with high effort)");
    stream({ type: "text_start" });
    assert.equal(after(1000), "Working… (32s · ↓ 100 tokens · thought for 31s)");
    emit("message_end", { message });
    assert.equal(after(1000), "Working… (33s · ↓ 10.5k tokens · thought for 31s)");
    // A retry or a queued message keeps the clock and the count.
    emit("agent_start");
    emit("message_start", { message });
    assert.equal(after(1000), "Working… (34s · ↓ 10.5k tokens)");
    // Time spent on a prompt is the user's, not the agent's.
    emit("ui_prompt_start");
    assert.equal(after(60_000), "Waiting for you (34s · ↓ 10.5k tokens)");
    emit("ui_prompt_end");
    assert.equal(shown, "Working… (34s · ↓ 10.5k tokens)");
    emit("agent_settled", { aborted: false });
    assert.equal(after(5000), undefined);
    emit("ui_prompt_start");
    assert.equal(shown, undefined);
    assert.deepEqual(entries, [{ ms: 34_000 }]);
    const drawEntry = (data?: object) => renderEntry!({ data }, {}, theme)?.render(40);
    assert.deepEqual(drawEntry({ ms: 66_000 }), [" ✻ Worked for 1m 6s"]);
    assert.equal(drawEntry(), undefined);
    // Short and interrupted runs leave nothing behind.
    for (const [ms, aborted] of [
      [29_000, false],
      [60_000, true],
    ] as const) {
      emit("agent_start");
      after(ms);
      emit("agent_settled", { aborted });
    }
    assert.equal(entries.length, 1);
  } finally {
    mock.timers.reset();
  }
});

test("helpers", () => {
  assert.equal(formatTokens(999), "999");
  assert.equal(formatTokens(1_250_000), "1.3m");
  assert.equal(mainArgument("{}"), "");
  assert.equal(formatElapsed(59_999), "59s");
  assert.equal(formatElapsed(61_000), "1m 1s");
  assert.equal(formatElapsed(75 * 60_000 + 3000), "1h 15m");
});
