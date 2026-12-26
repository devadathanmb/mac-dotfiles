import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Command, parseShell, programOf, type Word } from "./shell.ts";

// Keep these in step with permissions.deny in configs/claude/settings.json.
const SECRET_DIRECTORIES = [".aws", ".kube", ".secrets", ".ssh"];
const SECRET_FILES = [".pi/agent/auth.json", ".pi/agent/mcp-auth.json"];
const KEY_FILE = /[^/]\.(?:key|pem)$/i;

/** Programs whose arguments and stdin are code, so any mention counts as access. */
const INTERPRETER =
  /^(?:(?:ba|da|fi|k|z)?sh|eval|(?:agent-)?python[\d.]*|node|bun|deno|ruby|perl|php|lua|osascript)$/;
const MENTION = /(?<![\w.-])\.(?:aws|kube|secrets|ssh)(?![\w-])|pi\/agent\/(?:mcp-)?auth\.json/i;

type Secret = { path: string; directory: boolean };

/** Resolve symlinks, also for paths whose last segments do not exist yet. */
function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(realPath(parent), basename(path));
  }
}

const withRealPath = (path: string) => [...new Set([path, realPath(path)])];

function secrets(home: string): Secret[] {
  const list = (paths: string[], directory: boolean) =>
    paths.flatMap((path) =>
      withRealPath(join(home, path)).map((form) => ({ path: form, directory })),
    );
  return [...list(SECRET_DIRECTORIES, true), ...list(SECRET_FILES, false)];
}

function segmentMatches(pattern: string, segment: string): boolean {
  if (segment.startsWith(".") && !/^[.[]/.test(pattern)) return false;
  const source = pattern
    .replace(/\[!/g, "[^")
    .replace(/[.+^$(){}|\\]/g, (char, index: number) =>
      char === "^" && pattern[index - 1] === "[" ? char : "\\" + char,
    )
    .replaceAll("*", ".*")
    .replaceAll("?", ".");
  try {
    return new RegExp("^" + source + "$", "i").test(segment);
  } catch {
    return false;
  }
}

/** Whether a path, or anything a glob could expand to, is the secret or inside it. */
function reaches(path: string, secret: Secret, glob: boolean): boolean {
  const segments = path.split("/");
  const target = secret.path.split("/");
  if (glob && segments.includes("**"))
    return target.join("/").startsWith(segments.slice(0, segments.indexOf("**")).join("/") + "/");
  if (secret.directory ? segments.length < target.length : segments.length !== target.length)
    return false;
  // macOS volumes are case-insensitive by default.
  return target.every((segment, index) => {
    const candidate = segments[index]!;
    return glob
      ? segmentMatches(candidate, segment)
      : candidate.toLowerCase() === segment.toLowerCase();
  });
}

function isSecret(path: string, glob: boolean, home: string): boolean {
  const forms = glob ? [path] : withRealPath(path);
  if (forms.some((form) => KEY_FILE.test(form) && (glob || existsSync(form)))) return true;
  return secrets(home).some((secret) => forms.some((form) => reaches(form, secret, glob)));
}

function expandBraces(text: string): string[] {
  const match = /^(.*?)(?<!\$)\{([^{}]*,[^{}]*)\}(.*)$/s.exec(text);
  if (!match) return [text];
  const [, before, options, after] = match;
  return options!.split(",").flatMap((option) => expandBraces(before + option + after));
}

/** Paths a word may name: "x", "--flag=x", "NAME=x" and curl's "@x" all name x. */
function pathsIn(word: Word, directories: string[], home: string): string[] {
  return (word.glob ? expandBraces(word.text) : [word.text]).flatMap((text) => {
    const value = text
      .replace(/^(?:-{0,2}[\w.-]+=)?@?/, "")
      .replace(/(?<!\\)\$(?:HOME\b|\{HOME\})/g, () => home);
    return value ? directories.map((directory) => resolve(directory, value)) : [];
  });
}

function secretInWords(commands: Command[], cwd: string, home: string): string | undefined {
  // A path may be relative to any directory the script has changed into.
  const directories = [cwd];
  for (const command of commands) {
    for (const word of command.words) {
      if (pathsIn(word, directories, home).some((path) => isSecret(path, word.glob, home))) {
        return word.text.replaceAll("\\$", "$");
      }
    }
    if (command.words.some(({ text }) => INTERPRETER.test(basename(text)))) {
      const mention = MENTION.exec(
        [...command.words.map(({ text }) => text), ...command.heredocs].join("\n"),
      );
      if (mention) return mention[0];
    }
    const program = programOf(command);
    const target = program?.args.find(({ text }) => !text.startsWith("-"));
    if (program && /^(?:cd|pushd)$/.test(program.name)) {
      directories.push(...(target ? pathsIn(target, directories, home) : [home]));
    }
  }
  return undefined;
}

/** The first secret a Bash command names, if any. */
export function secretInCommand(source: string, cwd: string, home = homedir()): string | undefined {
  let commands: Command[];
  try {
    commands = parseShell(source);
  } catch {
    return MENTION.exec(source)?.[0];
  }
  return secretInWords(commands, cwd, home);
}

/** The given path if a file tool would reach a secret through it. */
export function secretInPath(path: string, cwd: string, home = homedir()): string | undefined {
  const plain = path.startsWith("file://")
    ? fileURLToPath(path)
    : path.replace(/^~(?=\/|$)/, () => home);
  return isSecret(resolve(cwd, plain), false, home) ? path : undefined;
}
