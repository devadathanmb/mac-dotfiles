import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import extension from "./index.ts";
import { PLAN_TOOL } from "./plan.ts";
import { changesInCommand } from "./readonly.ts";

type Handler = (event: object, ctx: unknown) => unknown;
type Result = { block?: boolean; reason?: string } | undefined;
type Tool = {
  name: string;
  execute(...args: unknown[]): Promise<{ content: { text: string }[]; terminate: boolean }>;
};

const VARIABLES = ["PI_PERMISSION_MODE", "PI_PERMISSION_MODE_BEFORE_PLAN"];
const startValues = VARIABLES.map((name) => process.env[name]);
afterEach(() => {
  VARIABLES.forEach((name, index) => {
    const value = startValues[index];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  });
});

/** Load the extension into a fake Pi in which the user gives the queued answers. */
function load({ mode = "bypass", hasUI = true, flag = false } = {}) {
  process.env.PI_PERMISSION_MODE = mode;
  const handlers = new Map<string, Handler>();
  const commands = new Map<string, { handler: Handler }>();
  const answers: (string | undefined)[] = [];
  const questions: string[] = [];
  const sent: unknown[] = [];
  let tool!: Tool;
  let cycle!: (ctx: unknown) => void;
  let active = ["read", "bash", "edit"];
  let status = "";
  const ask = async (title: string) => (questions.push(title), answers.shift());
  extension({
    on: (name: string, handler: Handler) => handlers.set(name, handler),
    registerCommand: (name: string, command: { handler: Handler }) => commands.set(name, command),
    registerTool: (definition: Tool) => (tool = definition),
    registerShortcut: (_key: string, options: { handler: typeof cycle }) =>
      (cycle = options.handler),
    registerFlag() {},
    getFlag: () => flag,
    getActiveTools: () => active,
    setActiveTools: (names: string[]) => (active = names),
    getAllTools: () => [
      { name: "mcp__docs__search", annotations: { readOnlyHint: true } },
      { name: "mcp__browse__execute" },
    ],
    sendUserMessage: (...args: unknown[]) => sent.push(args),
  } as never);
  const ctx = {
    cwd: "/tmp",
    hasUI,
    isIdle: () => true,
    ui: {
      theme: { fg: (_color: string, text: string) => text },
      setStatus: (_key: string, text: string) => (status = text),
      notify() {},
      select: ask,
      input: ask,
    },
  };
  return {
    answers,
    questions,
    sent,
    status: () => status,
    offersPlan: () => active.includes(PLAN_TOOL),
    cycle: () => cycle(ctx),
    start: (reason = "startup") => handlers.get("session_start")!({ reason }, ctx),
    run: (name: string, args = "") => commands.get(name)!.handler(args as never, ctx),
    call: (toolName: string, input: object) =>
      handlers.get("tool_call")!({ toolName, input }, ctx) as Promise<Result>,
    bash: (command: string) =>
      handlers.get("tool_call")!({ toolName: "bash", input: { command } }, ctx) as Promise<Result>,
    present: () => tool.execute("id", { plan: "1. Do it" }, undefined, undefined, ctx),
    sections() {
      const systemPromptOptions: { sections?: Record<string, string> } = { sections: { a: "b" } };
      handlers.get("before_agent_start")!({ systemPromptOptions }, ctx);
      return Object.keys(systemPromptOptions.sections!);
    },
  };
}

test("reading commands need no approval in plan mode", () => {
  for (const command of [
    "rg -n foo src | head -20",
    "cd src && ls -la && cat a.ts 2>/dev/null",
    "git -C repo log --oneline -5 && git diff HEAD~1 --stat",
    "git branch -a; git stash list; git remote -v; git config user.name",
    'for f in *.md; do wc -l "$f"; done',
    "if [ -f a ]; then cat a; fi",
    "case $x in a) echo 1;; esac",
    "x=$(git rev-parse HEAD); echo $x",
    "sed -n '1,20p' a.ts",
    "find . -name '*.ts' -type f",
    "awk '{print $1}' a",
    "gh pr view 12 --json title && gh search code foo",
    "research docs react 'hooks'",
    "npm ls --depth 0",
    "command -v rm",
    "python3 --version",
    "timeout 5 rg foo",
    "fd -e ts | xargs wc -l",
    "git branch --show-current 2>/dev/null; git remote -v 2>&1",
    "git tag -l 'v*'; git branch --contains abc",
    "uniq -c a; xxd -l 64 a",
    "sed 's/how/now/' a",
    "yq -o json . a.yml",
  ])
    assert.deepEqual(changesInCommand(command), [], command);
});

test("anything else is named", () => {
  const cases: [string, ...string[]][] = [
    ["echo hi > a.txt", "writing to a file"],
    ["{ echo a; } > b", "writing to a file"],
    ["mkdir a && touch b", "mkdir", "touch"],
    ["rm notes.md", "rm"],
    ["git commit -m x", "git commit"],
    ["git branch topic", "git branch"],
    ["git stash", "git stash"],
    ["git config user.name x", "git config"],
    ["git config user.name john.doe", "git config"],
    ["git diff --output=x", "git diff"],
    ["git reset --hard", "git reset --hard", "git reset"],
    ["sed -i '' s/a/b/ x", "sed"],
    ["find . -name x -delete", "find -delete", "find"],
    ["fd x -x touch", "fd"],
    ["fd x -Hx touch", "fd"],
    ["sed -n 'w b' a", "sed"],
    ["sed 's/a/b/w c' a", "sed"],
    ["awk -i inplace '{print}' a", "awk"],
    ["yq -s .name a.yml", "yq"],
    ["uniq a b", "uniq"],
    ["> a", "writing to a file"],
    ["awk '{print > \"b\"}' a", "awk"],
    ["gh pr merge 12", "gh pr merge"],
    ["gh api repos/a/b", "gh api repos/a/b"],
    ["npm install", "npm install"],
    ["python3 -c 'print(1)'", "python3"],
    ["bash -c 'touch x'", "bash", "touch"],
    ["ls; make $(touch x)", "touch", "make"],
    ["echo 'unterminated", "a command that could not be parsed"],
  ];
  for (const [command, ...changes] of cases)
    assert.deepEqual(changesInCommand(command), changes, command);
});

test("plan mode blocks edits and asks about other changes", async () => {
  const pi = load({ mode: "plan" });
  assert.match((await pi.call("edit", { path: "a.ts" }))?.reason ?? "", /present_plan/);
  assert.equal((await pi.call("write", { path: "a.ts" }))?.block, true);
  assert.equal(await pi.call("read", { path: "a.ts" }), undefined);
  assert.equal(await pi.bash("git status"), undefined);
  assert.equal(await pi.call("mcp__docs__search", {}), undefined);
  assert.deepEqual(pi.questions, []);

  pi.answers.push("Deny", "Allow once");
  assert.match((await pi.bash("npm test"))?.reason ?? "", /denied npm test/);
  assert.equal(await pi.call("mcp__browse__execute", { code: "x" }), undefined);
  assert.match(pi.questions[0]!, /^Plan mode is read-only\. Allow npm test\?/);
});

test("a session approval covers only what was asked, in that mode", async () => {
  const pi = load({ mode: "ask" });
  pi.answers.push("Allow for this session", undefined, "Deny");
  assert.equal(await pi.bash("aws s3 ls"), undefined);
  assert.equal(await pi.bash("aws s3 ls"), undefined);
  assert.equal(pi.questions.length, 1);
  assert.match((await pi.bash("aws s3 ls; rm -rf x"))?.reason ?? "", /denied rm -rf/);
  pi.run("permissions", "plan");
  assert.equal((await pi.bash("aws s3 ls"))?.block, true);
});

test("a denial passes on the reason", async () => {
  const pi = load({ mode: "ask" });
  pi.answers.push("Deny and say why", " use trash ");
  assert.equal((await pi.bash("rm -rf x"))?.reason, "The user denied rm -rf. They said: use trash");
});

test("without a user, changes are refused", async () => {
  const pi = load({ mode: "plan", hasUI: false });
  assert.match((await pi.bash("make"))?.reason ?? "", /no user is available/);
  assert.match((await pi.present()).content[0]!.text, /No user is available/);
});

test("the plan tool and rules are present only in plan mode", () => {
  const pi = load();
  pi.start();
  assert.equal(pi.offersPlan(), false);
  assert.deepEqual(pi.sections(), ["a"]);
  pi.cycle();
  assert.match(pi.status(), /ask permissions/);
  pi.cycle();
  assert.match(pi.status(), /plan mode/);
  assert.equal(pi.offersPlan(), true);
  assert.deepEqual(pi.sections(), ["a", "plan_mode"]);
  pi.cycle();
  assert.match(pi.status(), /bypass permissions/);
  assert.equal(pi.offersPlan(), false);
});

test("/plan starts a task or returns to the earlier mode", () => {
  const pi = load({ mode: "ask" });
  pi.run("plan", " fix the footer ");
  assert.equal(process.env.PI_PERMISSION_MODE, "plan");
  assert.deepEqual(pi.sent, [["fix the footer", undefined]]);
  pi.run("plan");
  assert.equal(process.env.PI_PERMISSION_MODE, "ask");
});

test("the earlier mode survives a new session", () => {
  const pi = load({ mode: "ask" });
  pi.run("plan");
  const next = load({ mode: "plan" });
  next.run("plan");
  assert.equal(process.env.PI_PERMISSION_MODE, "ask");
});

test("the prompt reveals characters that could disguise a command", async () => {
  const pi = load({ mode: "ask" });
  pi.answers.push("Deny");
  await pi.bash("rm -rf x\r\x1b[2Kls \u202eab\nls");
  assert.match(pi.questions[0]!, /rm -rf x\ufffd\ufffd\[2Kls \ufffdab\nls$/);
});

test("--plan applies at startup, not to later sessions", () => {
  const pi = load({ flag: true });
  pi.start("startup");
  assert.equal(process.env.PI_PERMISSION_MODE, "plan");
  pi.run("permissions", "bypass");
  pi.start("new");
  assert.equal(process.env.PI_PERMISSION_MODE, "bypass");
});

test("approving a plan leaves plan mode; anything else stays in it", async () => {
  const pi = load({ mode: "plan" });
  pi.answers.push("No, keep planning", "smaller steps");
  const revised = await pi.present();
  assert.match(revised.content[0]!.text, /changes to the plan: smaller steps/);
  assert.equal(revised.terminate, false);

  pi.answers.push(undefined);
  assert.equal((await pi.present()).terminate, true);
  assert.equal(process.env.PI_PERMISSION_MODE, "plan");

  pi.answers.push("Yes, and ask before risky commands");
  assert.match((await pi.present()).content[0]!.text, /implement it now/);
  assert.equal(process.env.PI_PERMISSION_MODE, "ask");
  assert.match((await pi.present()).content[0]!.text, /Plan mode is off/);
});
