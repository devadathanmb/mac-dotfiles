import { homedir } from "node:os";
import { basename, dirname, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import {
  type CodemodeToolDetails,
  formatReadLineRange,
  getLanguageFromPath,
  highlightCode,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import { getCapabilities, hyperlink } from "@earendil-works/pi-tui";
import { type Line, printable } from "./components.ts";
import { diffLines } from "./diff.ts";

type Args = Record<string, unknown>;
type Content = { type: string; text?: string };
export type Result = { content: Content[]; details?: unknown };
export type View = {
  args: Args;
  cwd: string;
  theme: Theme;
  expanded: boolean;
  isPartial: boolean;
  isError: boolean;
  expandKey: string;
};

/** How one tool is drawn: "Title(detail) note" above an indented body. */
export type Presenter = {
  title(view: View): string;
  detail(view: View): string;
  note?(view: View): string | undefined;
  body(result: Result, view: View): Line[];
};

const PREVIEW_LINES = 4;
const DIFF_PREVIEW_LINES = 24;
const WRITE_PREVIEW_LINES = 10;
const CALL_PREVIEW_LINES = 6;

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;
const text = (value: unknown) => (typeof value === "string" ? value : "");
const plainLines = (value: string) => printable(value).trimEnd().split("\n");
/** An argument that has to fit in the title row. */
const inline = (value: unknown) => plainLines(text(value)).join(" ");
const pathOf = (args: Args) => inline(args.path) || inline(args.file_path);

const outputLines = (content: Content[]) =>
  plainLines(
    content
      .filter(({ type }) => type === "text")
      .map((block) => block.text ?? "")
      .join("\n"),
  );

/** Shorten a list of lines, saying how many were left out. */
export function preview<T extends Line>(
  lines: T[],
  limit: number,
  { theme, expanded, expandKey }: View,
  keep: "start" | "end" = "start",
): (T | string)[] {
  const hidden = lines.length - limit;
  // The note takes a line itself, so hiding a single one gains nothing.
  if (expanded || hidden <= 1) return lines;
  const note = theme.fg("dim", `… +${hidden} lines (${expandKey} to expand)`);
  return keep === "start" ? [...lines.slice(0, limit), note] : [note, ...lines.slice(-limit)];
}

/** Output text; the end is kept while it streams and after a failure, where the news is. */
export function outputBody(result: Result, view: View): string[] {
  const lines = outputLines(result.content);
  const shown = view.expanded ? lines : lines.filter((line) => line.trim());
  // Tools end a failure with what went wrong, such as the exit code.
  const colorOf = (line: string, index: number) => {
    if (view.isError && index === shown.length - 1) return "error";
    return line === "(no output)" ? "dim" : "toolOutput";
  };
  return preview(
    shown.map((line, index) => view.theme.fg(colorOf(line, index), line)),
    PREVIEW_LINES,
    view,
    view.isPartial || view.isError ? "end" : "start",
  );
}

/** A one-line summary that expands to the full content. Failures show their message instead. */
function summaryBody(result: Result, view: View, summary: string, full: () => string[]): string[] {
  if (view.isError || view.isPartial) return outputBody(result, view);
  const head = view.theme.fg("toolOutput", summary);
  return view.expanded ? [head, ...full()] : [head];
}

function highlighted(lines: string[], path: string, theme: Theme): string[] {
  const language = getLanguageFromPath(path);
  return language
    ? highlightCode(lines.join("\n"), language)
    : lines.map((line) => theme.fg("toolOutput", line));
}

/** A path relative to the session or home directory, linked to the file. */
function displayPath(path: string, cwd: string): string {
  if (!path) return "";
  const absolute = resolve(
    cwd,
    path.replace(/^~(?=\/|$)/, () => homedir()),
  );
  const inside = (root: string) => absolute.startsWith(root + sep);
  const short = inside(cwd)
    ? relative(cwd, absolute)
    : inside(homedir())
      ? "~/" + relative(homedir(), absolute)
      : absolute;
  return getCapabilities().hyperlinks ? hyperlink(short, pathToFileURL(absolute).href) : short;
}

const isSkill = (args: Args) => basename(pathOf(args)) === "SKILL.md";

const shell = (title: string): Presenter => ({
  title: () => title,
  detail({ args, expanded }) {
    const lines = plainLines(text(args.command));
    return expanded ? lines.join("\n") : lines[0]!;
  },
  note({ args, expanded }) {
    const hidden = plainLines(text(args.command)).length - 1;
    return expanded || !hidden ? undefined : `+${plural(hidden, "line")}`;
  },
  body: outputBody,
});

const search = (title: string, noun: string, detail: (args: Args) => string): Presenter => ({
  title: () => title,
  detail: ({ args, cwd }) =>
    [detail(args), displayPath(inline(args.path), cwd)].filter(Boolean).join(" in "),
  body(result, view) {
    const lines = outputLines(result.content).filter(Boolean);
    return summaryBody(result, view, `Found ${plural(lines.length, noun)}`, () =>
      lines.map((line) => view.theme.fg("toolOutput", line)),
    );
  },
});

const read: Presenter = {
  title: ({ args }) => (isSkill(args) ? "Skill" : "Read"),
  detail({ args, cwd }) {
    const path = pathOf(args);
    return isSkill(args)
      ? basename(dirname(path))
      : displayPath(path, cwd) + formatReadLineRange(args.offset as number, args.limit as number);
  },
  body(result, view) {
    const isImage = result.content.some(({ type }) => type === "image");
    const count = outputLines(result.content).length;
    const lines = summaryBody(
      result,
      view,
      isImage ? "Read image" : `Read ${plural(count, "line")}`,
      () =>
        highlighted(
          plainLines(result.content.map((block) => block.text ?? "").join("\n")),
          pathOf(view.args),
          view.theme,
        ),
    );
    const blindModel = (result.details as { imageUnsupportedByModel?: string } | undefined)
      ?.imageUnsupportedByModel;
    return blindModel
      ? [...lines, view.theme.fg("warning", `${blindModel} cannot see images`)]
      : lines;
  },
};

const write: Presenter = {
  title: () => "Write",
  detail: ({ args, cwd }) => displayPath(pathOf(args), cwd),
  // A long file takes a while to stream, so show that it is growing.
  note: ({ args, isPartial }) =>
    isPartial && text(args.content)
      ? plural(plainLines(text(args.content)).length, "line")
      : undefined,
  body(result, view) {
    if (view.isError || view.isPartial) return outputBody(result, view);
    const { theme, expanded } = view;
    const lines = plainLines(text(view.args.content));
    if (lines.length === 1 && !lines[0]) return [theme.fg("toolOutput", "Wrote an empty file")];
    // Only the lines that can be shown need colors. One more than the limit is never hidden.
    const shown = expanded ? lines : lines.slice(0, WRITE_PREVIEW_LINES + 1);
    const width = String(shown.length).length;
    const numbered = highlighted(shown, pathOf(view.args), theme).map(
      (line, index) => theme.fg("toolDiffContext", `${String(index + 1).padStart(width)} `) + line,
    );
    return [
      theme.fg("toolOutput", `Wrote ${plural(lines.length, "line")}`),
      ...preview([...numbered, ...lines.slice(shown.length)], WRITE_PREVIEW_LINES, view),
    ];
  },
};

const edit: Presenter = {
  title: () => "Edit",
  detail: ({ args, cwd }) => displayPath(pathOf(args), cwd),
  body(result, view) {
    const diff = (result.details as { diff?: string } | undefined)?.diff;
    if (view.isError || !diff) return outputBody(result, view);
    const lines = diff.split("\n");
    const count = (sign: string) => lines.filter((line) => line.startsWith(sign)).length;
    const summary = `Added ${plural(count("+"), "line")}, removed ${plural(count("-"), "line")}`;
    return [
      view.theme.fg("toolOutput", summary),
      ...preview(diffLines(diff, pathOf(view.args), view.theme), DIFF_PREVIEW_LINES, view),
    ];
  },
};

type NestedCall = CodemodeToolDetails["calls"][number];

/** The telling argument of a nested call, whose arguments are JSON that may be cut short. */
export function mainArgument(json: string): string {
  const match = /"(?:command|path|pattern|query)":"((?:\\.|[^"\\])*)/.exec(json);
  if (!match) return json === "{}" ? "" : json;
  const value = match[1]!;
  try {
    return plainLines(JSON.parse(`"${value}"`)).join(" ");
  } catch {
    return value;
  }
}

function nestedCall({ name, args, status }: NestedCall, theme: Theme): string {
  const icons = {
    running: theme.fg("muted", "…"),
    ok: theme.fg("success", "✓"),
    error: theme.fg("error", "✗"),
    cancelled: theme.fg("muted", "⊘"),
  };
  return `${icons[status]} ${theme.fg("toolOutput", name)} ${theme.fg("muted", mainArgument(args))}`;
}

const codemode: Presenter = {
  title: () => "Codemode",
  detail: () => "",
  body(result, view) {
    const calls = (result.details as Partial<CodemodeToolDetails> | undefined)?.calls ?? [];
    const lines = preview(
      calls.map((call) => nestedCall(call, view.theme)),
      CALL_PREVIEW_LINES,
      view,
      "end",
    );
    if (view.isPartial) return lines;
    const isHeader = ({ text = "" }: Content) => /^Script (?:completed|failed)\n/.test(text);
    const content = result.content.filter((block, index) => index > 0 || !isHeader(block));
    const hasOutput = content.some((block) => block.text?.trim());
    return hasOutput ? [...lines, ...outputBody({ ...result, content }, view)] : lines;
  },
};

export const presenters: Record<string, Presenter | undefined> = {
  bash: shell("Bash"),
  powershell: shell("PowerShell"),
  read,
  write,
  edit,
  codemode,
  grep: search("Grep", "line", (args) => inline(args.pattern)),
  find: search("Find", "file", (args) => inline(args.pattern)),
  ls: search("List", "item", () => ""),
};
