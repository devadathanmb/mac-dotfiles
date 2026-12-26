import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { Lines, Marked } from "./components.ts";
import { toolRow } from "./rows.ts";
import { mainArgument } from "./tools.ts";
import { formatElapsed } from "./working.ts";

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
  ]);
  assert.equal(
    draw("read", { args: { path: "gone" }, output: "ENOENT", isError: true })[1],
    "   ⎿  ENOENT",
  );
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

test("unchanged rows return the same array", () => {
  const row = new Marked("● ", new Lines(["a"], { wrap: true }));
  assert.equal(row.render(20), row.render(20));
});

test("helpers", () => {
  assert.equal(mainArgument("{}"), "");
  assert.equal(formatElapsed(59_999), "59s");
  assert.equal(formatElapsed(61_000), "1m 1s");
});
