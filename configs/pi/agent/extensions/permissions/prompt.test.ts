import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { type Answer, choose, Prompt, type Question } from "./prompt.ts";

initTheme("dark");
const theme = {
  fg: (_color: string, text: string) => text,
  bg: (_color: string, text: string) => text,
  bold: (text: string) => text,
} as never;
const KEYS: Record<string, string> = {
  "tui.select.up": "up",
  "tui.select.down": "down",
  "tui.select.confirm": "enter",
  "tui.select.cancel": "escape",
  "app.tools.expand": "ctrl+o",
};
const keybindings = { matches: (data: string, id: string) => KEYS[id] === data } as never;

const question: Question = {
  title: "Run this command?",
  color: "warning",
  reason: { subjects: [{ name: "rm -rf", effect: "deletes files permanently" }] },
  code: { text: "rm -rf build", language: "bash" },
  choices: [
    { label: "Allow", color: "success" },
    { label: "Deny", color: "error" },
    { label: "Deny and say why", color: "error", feedback: "What instead?" },
  ],
};

function open(overrides: Partial<Question> = {}) {
  const answers: (Answer | undefined)[] = [];
  const prompt = new Prompt({ ...question, ...overrides }, theme, keybindings, (answer) =>
    answers.push(answer),
  );
  return {
    answers,
    press: (...keys: string[]) => keys.forEach((key) => prompt.handleInput(key)),
    lines(width = 40) {
      const lines = prompt.render(width);
      for (const line of lines) assert.ok(visibleWidth(line) <= width, line);
      return lines.map((line) => stripTerminalSequences(line).trimEnd());
    },
  };
}

test("the prompt shows the reason, the command and the choices", () => {
  assert.deepEqual(open().lines(), [
    "─".repeat(40),
    " Run this command?",
    " rm -rf deletes files permanently",
    "",
    "",
    "  rm -rf build",
    "",
    "",
    " ❯ 1. Allow",
    "   2. Deny",
    "   3. Deny and say why",
    "",
    " ↑↓ or 1-3 choose · enter confirm · esc",
    " cancel",
    "─".repeat(40),
  ]);
});

test("choices are picked by moving, by number, or not at all", () => {
  const prompt = open();
  prompt.press("down", "enter", "up", "enter", "2", "4", "x", "escape");
  assert.deepEqual(
    prompt.answers.map((answer) => answer?.label),
    ["Deny", "Allow", "Deny", undefined],
  );
});

test("a choice can ask for a line of text", () => {
  const prompt = open();
  prompt.press("3");
  assert.ok(prompt.lines().some((line) => line.includes("What instead?")));
  // Digits are text now, and escape returns to the choices.
  prompt.press("1", "escape");
  assert.deepEqual(prompt.answers, []);
  prompt.press("enter", ..."use trash 2 ", "enter");
  assert.deepEqual(prompt.answers, [{ label: "Deny and say why", feedback: "use trash 2" }]);
  for (let width = 8; width < 60; width++) prompt.lines(width);
});

test("a long command says how much is hidden and expands", () => {
  const text = Array.from({ length: 30 }, (_, index) => "echo " + index).join("\n");
  const prompt = open({ code: { text, language: "bash" } });
  assert.ok(prompt.lines().some((line) => /… 18 more lines/.test(line)));
  assert.ok(!prompt.lines().includes("  echo 29"));
  prompt.press("ctrl+o");
  assert.ok(prompt.lines().includes("  echo 29"));
});

test("wide and narrow terminals fit", () => {
  const prompt = open({ code: { text: "模型 😀\t".repeat(20), language: "bash" } });
  for (let width = 8; width < 90; width++) prompt.lines(width);
});

test("aborting closes the prompt", async () => {
  const abort = new AbortController();
  const ctx = {
    mode: "tui",
    ui: {
      custom: (create: (...args: unknown[]) => { dispose(): void }) =>
        new Promise((resolve) => {
          const component = create({}, theme, keybindings, (answer: unknown) => {
            component.dispose();
            resolve(answer);
          });
        }),
    },
  } as never;
  const answer = choose(ctx, question, { signal: abort.signal });
  abort.abort();
  assert.equal(await answer, undefined);
  assert.equal(await choose(ctx, question, { signal: abort.signal }), undefined);
});
