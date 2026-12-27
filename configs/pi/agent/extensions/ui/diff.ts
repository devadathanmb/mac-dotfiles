import { getLanguageFromPath, highlightCode, type Theme } from "@earendil-works/pi-coding-agent";
import { backgroundAnsi, mixColors } from "@earendil-works/pi-tui";
import { type Line, printable } from "./components.ts";

type Range = { start: number; end: number };
type Row = {
  sign: "+" | "-" | " ";
  number: string;
  code: string;
  /** The code with syntax colors. */
  painted: string;
  /** The parts of a changed line that differ from its counterpart. */
  changed: Range[];
};

/** Highlighting runs again whenever the row is redrawn, so very large diffs go without. */
const MAX_HIGHLIGHTED_LENGTH = 200_000;
const MAX_COMPARED_PAIRS = 40_000;
/** Lines sharing less than this were rewritten, and marking most of their words would only add noise. */
const MIN_SHARED = 0.4;
/** How far the background of changed words moves from the line's tint to the diff color. */
const MARK_STRENGTH = 0.3;

const visibleLength = (text: string) => text.replace(/\s/g, "").length;

/** The ranges of two versions of a line that differ, compared word by word. */
export function changedWords(before: string, after: string): [Range[], Range[]] {
  const words = (line: string) => line.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];
  const a = words(before);
  const b = words(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < Math.min(a.length, b.length) - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++;

  const rows = a.length - head - tail;
  const columns = b.length - head - tail;
  const keptA = new Set<number>();
  const keptB = new Set<number>();
  for (let i = 0; i < head; i++) {
    keptA.add(i);
    keptB.add(i);
  }
  for (let i = 1; i <= tail; i++) {
    keptA.add(a.length - i);
    keptB.add(b.length - i);
  }

  // Longest common subsequence of the words between the shared start and end.
  if (rows * columns <= MAX_COMPARED_PAIRS) {
    const lengths = Array.from({ length: rows + 1 }, () => new Uint32Array(columns + 1));
    for (let i = rows - 1; i >= 0; i--) {
      for (let j = columns - 1; j >= 0; j--) {
        lengths[i]![j] =
          a[head + i] === b[head + j]
            ? lengths[i + 1]![j + 1]! + 1
            : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
      }
    }
    for (let i = 0, j = 0; i < rows && j < columns;) {
      if (a[head + i] === b[head + j]) {
        keptA.add(head + i++);
        keptB.add(head + j++);
      } else if (lengths[i + 1]![j]! >= lengths[i]![j + 1]!) i++;
      else j++;
    }
  }

  const shared = visibleLength(a.filter((_, index) => keptA.has(index)).join(""));
  const shorter = Math.min(visibleLength(before), visibleLength(after));
  if (shared < shorter * MIN_SHARED) return [[], []];
  return [changedRanges(a, keptA, before), changedRanges(b, keptB, after)];
}

function changedRanges(words: string[], kept: Set<number>, line: string): Range[] {
  const ranges: Range[] = [];
  let offset = 0;
  words.forEach((word, index) => {
    const start = offset;
    offset += word.length;
    if (kept.has(index)) return;
    const last = ranges.at(-1);
    // Neighboring words read as one change, including the space between them.
    if (last && !line.slice(last.end, start).trim()) last.end = offset;
    else ranges.push({ start, end: offset });
  });
  return ranges.map(({ start, end }) => {
    const text = line.slice(start, end);
    if (!text.trim()) return { start, end };
    return {
      start: start + text.length - text.trimStart().length,
      end: end - text.length + text.trimEnd().length,
    };
  });
}

/** Find the changed words of removed lines and the added ones that replace them, paired in order. */
function compareLines(rows: Row[]): void {
  for (let index = 0; index < rows.length;) {
    const runOf = (sign: string, from: number) => {
      let end = from;
      while (rows[end]?.sign === sign) end++;
      return rows.slice(from, end);
    };
    const removed = runOf("-", index);
    const added = runOf("+", index + removed.length);
    removed.forEach((row, line) => {
      const replacement = added[line];
      if (replacement) {
        [row.changed, replacement.changed] = changedWords(row.code, replacement.code);
      }
    });
    index += removed.length + added.length || 1;
  }
}

/** Highlight the old and the new code separately, so strings and comments can span lines. */
function highlightRows(rows: Row[], language: string | undefined): void {
  for (const sign of ["-", "+"]) {
    const side = rows.filter((row) => row.sign === sign || row.sign === " ");
    if (!side.length) continue;
    const lines = highlightCode(side.map((row) => row.code).join("\n"), language);
    side.forEach((row, index) => (row.painted = lines[index] ?? row.code));
  }
}

/** Wrap ranges of the visible text, leaving the color codes between them alone. */
function mark(painted: string, ranges: Range[], open: string, close: string): string {
  let offset = 0;
  return painted
    .split(/(\x1b\[[\d;]*m)/)
    .map((part) => {
      if (part.startsWith("\x1b")) return part;
      let result = "";
      let done = 0;
      for (const range of ranges) {
        const start = Math.max(range.start - offset, 0);
        const end = Math.min(range.end - offset, part.length);
        if (start >= end) continue;
        result += part.slice(done, start) + open + part.slice(start, end) + close;
        done = end;
      }
      offset += part.length;
      return result + part.slice(done);
    })
    .join("");
}

function drawRow({ sign, number, painted, changed }: Row, theme: Theme): Line {
  const gutter = sign + number + " ";
  if (sign === " ") return theme.fg("toolDiffContext", gutter) + painted;
  const [color, tint] =
    sign === "+"
      ? (["toolDiffAdded", "toolSuccessBg"] as const)
      : (["toolDiffRemoved", "toolErrorBg"] as const);
  const lineBackground = theme.getBgAnsi(tint);
  const words = changed.length
    ? mark(
        painted,
        changed,
        backgroundAnsi(
          mixColors(theme.colors[tint], theme.colors[color], MARK_STRENGTH, "srgb"),
          theme.getColorMode(),
        ),
        lineBackground,
      )
    : painted;
  return {
    text: theme.fg(color, gutter) + words,
    // Cutting a line resets its style before the ellipsis.
    background: (part) => theme.bg(tint, part.replaceAll("\x1b[0m", "\x1b[0m" + lineBackground)),
  };
}

/** Draw the diff of Pi's edit tool with syntax colors, tinted lines and marked words. */
export function diffLines(diff: string, path: string, theme: Theme): Line[] {
  const language = diff.length <= MAX_HIGHLIGHTED_LENGTH ? getLanguageFromPath(path) : undefined;
  const result: Line[] = [];
  let hunk: Row[] = [];
  const finishHunk = () => {
    compareLines(hunk);
    highlightRows(hunk, language);
    for (const row of hunk) result.push(drawRow(row, theme));
    hunk = [];
  };
  for (const line of printable(diff).split("\n")) {
    const [, sign, number, code] = /^([-+ ])( *\d+) (.*)$/s.exec(line) ?? [];
    if (sign && number && code !== undefined) {
      hunk.push({ sign: sign as Row["sign"], number, code, painted: code, changed: [] });
    } else {
      // Unchanged lines were left out here.
      finishHunk();
      result.push(theme.fg("toolDiffContext", line));
    }
  }
  finishHunk();
  return result;
}
