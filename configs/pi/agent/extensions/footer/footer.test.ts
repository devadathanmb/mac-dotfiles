import assert from "node:assert/strict";
import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { visibleWidth } from "@earendil-works/pi-tui";
import { parseNumstat, parseStatus } from "./git.ts";
import extension from "./index.ts";
import { layoutRows } from "./layout.ts";

type Handler = (event: unknown, ctx: unknown) => unknown;
type Drawn = { render(width: number): string[]; dispose(): void };

const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };

const now = () => Math.floor(Date.now() / 1000);
const opus = {
  name: "Opus 5.5",
  id: "opus",
  provider: "anthropic",
  api: "anthropic-messages",
  baseUrl: "https://api.anthropic.com",
  contextWindow: 1_000_000,
};
const answer = {
  role: "assistant",
  provider: "anthropic",
  model: "opus",
  timestamp: Date.now(),
  usage: { input: 100, cacheRead: 9900, cacheWrite: 0, cost: { total: 18.05 } },
};

/** Run the extension in a fake session, whose context tests may change between renders. */
async function startSession(statuses = new Map<string, string>()) {
  const handlers = new Map<string, Handler>();
  const commands = new Map<string, { handler: Handler }>();
  const notices: string[] = [];
  let footer: Drawn | undefined;
  let gitReads = 0;
  const session = {
    model: opus as Partial<typeof opus>,
    context: {
      tokens: 430_000 as number | null,
      percent: 43 as number | null,
      contextWindow: 1_000_000,
    },
    entries: [{ type: "message", message: answer }] as unknown[],
  };
  const pi = {
    on: (name: string, handler: Handler) => handlers.set(name, handler),
    registerCommand: (name: string, command: { handler: Handler }) => commands.set(name, command),
    appendEntry: (customType: string, data: unknown) =>
      session.entries.push({ type: "custom", customType, data }),
    getThinkingLevel: () => "medium",
    exec: async (_command: string, args: string[]) => {
      const isStatus = args.includes("status");
      if (isStatus) gitReads++;
      return {
        code: 0,
        stdout: isStatus
          ? "## redesign...origin/redesign [ahead 1]\n M index.ts\n"
          : "1483\t0\tindex.ts\n",
      };
    },
  };
  const ctx = {
    mode: "tui",
    cwd: "/Users/example/repos/nokku",
    get model() {
      return session.model;
    },
    modelRegistry: { isUsingOAuth: () => false },
    getContextUsage: () => session.context,
    sessionManager: {
      getEntries: () => session.entries,
      getBranch: () => session.entries,
      getLeafId: () => String(session.entries.length),
      getHeader: () => ({ timestamp: new Date(Date.now() - 79 * 60_000).toISOString() }),
    },
    ui: {
      notify: (text: string) => notices.push(text),
      setFooter: (create: (...args: unknown[]) => Drawn) => {
        const data = {
          onBranchChange: () => () => {},
          getGitBranch: () => "redesign",
          getExtensionStatuses: () => statuses,
        };
        const previous = footer;
        footer = create({ requestRender() {} }, theme, data);
        previous?.dispose();
      },
    },
  };
  extension(pi as never);
  const emit = (name: string, event: object = {}) => handlers.get(name)!(event, ctx);
  await emit("session_start");
  await new Promise((resolve) => setTimeout(resolve, 5));
  return {
    session,
    notices,
    gitReads: () => gitReads,
    emit,
    run: (name: string) => commands.get(name)!.handler("", ctx),
    render: (width = 180) => footer!.render(width).map(stripVTControlCharacters),
    stop: () => {
      footer!.dispose();
      emit("session_shutdown");
    },
  };
}

const anthropicHeaders = () => ({
  "anthropic-ratelimit-unified-5h-utilization": "0.41",
  "anthropic-ratelimit-unified-5h-reset": String(now() + 15_060),
  "anthropic-ratelimit-unified-7d-utilization": "0.5",
  "anthropic-ratelimit-unified-7d-reset": String(now() + 172_800),
});
const codexHeaders = (percent: number) => ({
  "x-codex-primary-used-percent": String(percent),
  "x-codex-primary-window-minutes": "300",
});

test("two rows show the session, directory and quota", async () => {
  const { emit, render, stop } = await startSession();
  emit("after_provider_response", { headers: anthropicHeaders() });
  const [first, second, ...rest] = render();
  assert.match(first!, /◆ Opus 5\.5 · medium.*43%.*430k\/1M.*cache 99% .*\$18\.05.*1h19m.*5h.*41%/);
  assert.match(second!, /nokku.*redesign\* ↑1.*\+1483.*−0.*7d.*50%/);
  assert.deepEqual(rest, []);
  for (let width = 1; width <= 240; width++) {
    for (const line of render(width))
      assert.ok(visibleWidth(line) <= width, `overflow at ${width}: ${line}`);
  }
  stop();
});

test("a new model starts with no quota, cache or cost, and unknown context shows as ?", async () => {
  const { session, emit, render, stop } = await startSession();
  emit("after_provider_response", { headers: anthropicHeaders() });
  session.model = { ...opus, name: "模型 😀", id: "sol", provider: "openai" };
  session.context = { tokens: null, percent: null, contextWindow: 200_000 };
  session.entries = [];
  assert.doesNotMatch(render().join("\n"), /5h|7d|cache|\$18/);
  assert.match(render()[0]!, /\?%.*\?\/200k/);
  for (let width = 1; width <= 120; width++) {
    for (const line of render(width))
      assert.ok(visibleWidth(line) <= width, `overflow at ${width}: ${line}`);
  }
  emit("after_provider_response", { headers: codexHeaders(25) });
  assert.match(render()[0]!, /5h.*25%/);
  stop();
});

test("incomplete usage in a session file does not break the footer", async () => {
  const { session, render, stop } = await startSession();
  session.entries.push(
    { type: "message", message: { ...answer, usage: undefined } },
    { type: "message", message: { role: "toolResult", usage: { input: 1 } } },
    { type: "usage", kind: "cache_warm", provider: "anthropic", model: "opus" },
  );
  assert.match(render()[0]!, /cache 99% .*\$18\.05/);
  stop();
});

test("replacing the footer keeps usage updates working", async () => {
  const { emit, render, stop } = await startSession();
  await emit("session_start");
  emit("after_provider_response", { headers: codexHeaders(35) });
  assert.match(render()[0]!, /5h.*35%/);
  stop();
});

test("other extensions' statuses sit below a blank line", async () => {
  const { render, stop } = await startSession(
    new Map([
      ["b", "two\nlines"],
      ["a", "one"],
    ]),
  );
  assert.deepEqual(render().slice(2), ["", "  one two lines"]);
  stop();
});

test("the footer rereads Git after a turn", async () => {
  const { gitReads, emit, stop } = await startSession();
  const before = gitReads();
  emit("message_end");
  assert.equal(gitReads(), before);
  emit("turn_end");
  assert.equal(gitReads(), before + 1);
  stop();
});

test("/usage explains the quota", async () => {
  const { emit, run, notices, stop } = await startSession();
  await run("usage");
  emit("after_provider_response", { headers: anthropicHeaders() });
  await run("usage");
  assert.match(notices[0]!, /^Usage not reported\.\nCheck https:\/\/claude\.ai\/settings\/usage\n/);
  assert.match(
    notices[1]!,
    /^5h: 41\.0% used; resets 4h \d\dm\n7d: 50\.0% used; resets .*\nSource: response headers$/,
  );
  stop();
});

test("rows shorten their left side before the right columns lose detail", () => {
  const left = [["session details", "session"], ["path"]];
  const right = [
    ["5h meter", "7d meter"],
    ["5h", "7d"],
  ];
  assert.deepEqual(layoutRows(29, left, right), [
    "  session details  5h meter",
    "  path             7d meter",
  ]);
  assert.deepEqual(layoutRows(21, left, right), ["  session  5h meter", "  path     7d meter"]);
  assert.deepEqual(layoutRows(15, left, right), ["  session  5h", "  path     7d"]);
  assert.deepEqual(layoutRows(4, left, right), ["", ""]);
});

test("Git output is parsed", () => {
  const parse = (header: string) => parseStatus(`## ${header}\n`);
  assert.deepEqual(parse("main...origin/main [ahead 2, behind 3]"), {
    branch: "main",
    dirty: false,
    ahead: 2,
    behind: 3,
  });
  assert.equal(parse("No commits yet on trunk").branch, "trunk");
  assert.equal(parse("HEAD (no branch)").branch, "HEAD (no branch)");
  assert.equal(parseStatus("## main\n?? new.ts\n").dirty, true);
  assert.deepEqual(parseNumstat("3\t1\ta\n-\t-\timage.png\n2\t0\tb\n"), { added: 5, removed: 1 });
});
