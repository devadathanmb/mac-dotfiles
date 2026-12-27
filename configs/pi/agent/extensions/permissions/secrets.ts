import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Command, parseShell, programOf, type Word } from "./shell.ts";

// Keep these in step with permissions.deny in configs/claude/settings.json.
const SECRET_DIRECTORIES = [".aws", ".kube", ".secrets", ".ssh"];
const SECRET_FILES = [
  ".codex/auth.json",
  ".config/gh/hosts.yml",
  ".netrc",
  ".npmrc",
  ".pi/agent/auth.json",
  ".pi/agent/mcp-auth.json",
];
const KEY_FILE = /[^/]\.(?:key|pem)$/i;
const ENV_FILE = /^\.env(?!\.(?:dist|example|sample|template)$)(?:\.[\w.-]+)?$/i;

/** Programs that use or describe a .env file without printing it. */
const ENV_READERS = new Set([".", "[", "[[", "ls", "source", "stat", "test"]);

/** Programs whose arguments and stdin are code, so any mention counts as access. */
const INTERPRETER =
  /^(?:(?:ba|da|fi|k|z)?sh|eval|(?:agent-)?python[\d.]*|node|bun|deno|ruby|perl|php|lua|osascript)$/;
const MENTION =
  /(?<![\w.-])\.(?:aws|kube|netrc|secrets|ssh)(?![\w-])|(?:pi\/agent\/(?:mcp-)?|\.codex\/)auth\.json|gh\/hosts\.yml/i;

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

/** A check for secret paths. It remembers its answers, because long scripts repeat many words. */
function secretCheck(home: string): (path: string, glob: boolean) => boolean {
  const known = secrets(home);
  const answers = new Map<string, boolean>();
  const isSecret = (path: string, glob: boolean) => {
    const forms = glob ? [path] : withRealPath(path);
    if (forms.some((form) => KEY_FILE.test(form) && (glob || existsSync(form)))) return true;
    return known.some((secret) => forms.some((form) => reaches(form, secret, glob)));
  };
  return (path, glob) => {
    const key = `${glob}:${path}`;
    const answer = answers.get(key) ?? isSecret(path, glob);
    answers.set(key, answer);
    return answer;
  };
}

/** Whether a path names an existing .env file, which holds a project's credentials. */
function isEnvFile(path: string, glob: boolean): boolean {
  const name = basename(path);
  return glob
    ? segmentMatches(name, ".env") && existsSync(join(dirname(path), ".env"))
    : ENV_FILE.test(name) && existsSync(path);
}

/** Whether a command only loads the .env file a word names, as in "source .env" and "--env-file .env". */
function loadsEnvFile(command: Command, index: number): boolean {
  const { words } = command;
  return (
    ENV_READERS.has(programOf(command)?.name ?? "") ||
    words[index]!.text.startsWith("--env-file=") ||
    words[index - 1]?.text === "--env-file"
  );
}

function expandBraces(text: string): string[] {
  const match = /^(.*?)(?<!\$)\{([^{}]*,[^{}]*)\}(.*)$/s.exec(text);
  if (!match) return [text];
  const [, before, options, after] = match;
  return options!.split(",").flatMap((option) => expandBraces(before + option + after));
}

/** Paths a word may name: "x", "--flag=x", "NAME=x" and curl's "@x" all name x. */
function pathsIn(word: Word, directories: Iterable<string>, home: string): string[] {
  return (word.glob ? expandBraces(word.text) : [word.text]).flatMap((text) => {
    const value = text
      .replace(/^(?:-{0,2}[\w.-]+=)?@?/, "")
      .replace(/(?<!\\)\$(?:HOME\b|\{HOME\})/g, () => home);
    if (!value) return [];
    return Array.from(directories, (directory) =>
      resolve(
        directory,
        value.replace(/(?<!\\)\$(?:PWD\b|\{PWD\})/g, () => directory),
      ),
    );
  });
}

function secretInWords(commands: Command[], cwd: string, home: string): string | undefined {
  // A path may be relative to any directory the script has changed into.
  const directories = new Set([cwd]);
  const isSecret = secretCheck(home);
  for (const command of commands) {
    for (const [index, word] of command.words.entries()) {
      const reachesSecret = pathsIn(word, directories, home).some(
        (path) =>
          isSecret(path, word.glob) ||
          (isEnvFile(path, word.glob) && !loadsEnvFile(command, index)),
      );
      if (reachesSecret) return word.text.replaceAll("\\$", "$");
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
      for (const path of target ? pathsIn(target, directories, home) : [home])
        directories.add(path);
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
  const absolute = resolve(cwd, plain);
  return secretCheck(home)(absolute, false) || isEnvFile(absolute, false) ? path : undefined;
}
