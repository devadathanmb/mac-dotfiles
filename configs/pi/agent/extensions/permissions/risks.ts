import { type Command, parseShell, programOf, type Word } from "./shell.ts";

/** Programs that ask first in ask mode. aws and nc match permissions.ask in Claude Code. */
const RISKY_PROGRAMS = new Set(["aws", "dd", "diskutil", "doas", "nc", "shred", "sudo"]);

/** Flags of find and fd that run the rest of their arguments as a command. */
const EXEC_FLAG = /^(?:-exec|-execdir|-ok|-okdir|-x|-X|--exec|--exec-batch)$/;

export const UNPARSED = "a command that could not be parsed";

/** Split "git -C dir push -f" into its subcommand and that subcommand's arguments. */
export function gitCommand(args: Word[]): { name: string; args: string[] } {
  const words = args.map(({ text }) => text);
  let index = 0;
  while (words[index]?.startsWith("-"))
    index += /^(?:-[cC]|--git-dir|--work-tree|--namespace)$/.test(words[index]!) ? 2 : 1;
  return { name: words[index] ?? "", args: words.slice(index + 1) };
}

/** Git commands that lose work: published history, uncommitted changes, stashes or branches. */
function gitRisk(words: Word[]): string | undefined {
  const { name, args } = gitCommand(words);
  const has = (pattern: RegExp) => args.some((arg) => pattern.test(arg));
  switch (name) {
    case "push":
      return has(/^(?:-\w*f|--force|\+)/) ? "git push --force" : undefined;
    case "reset":
      return has(/^--hard$/) ? "git reset --hard" : undefined;
    case "clean":
      return has(/^(?:-\w*f|--force)/) ? "git clean" : undefined;
    case "checkout":
      return has(/^(?:--|\.|-f|--force)$/) ? "git checkout of files" : undefined;
    case "restore":
      return has(/^(?:-S|--staged)$/) && !has(/^(?:-W|--worktree)$/) ? undefined : "git restore";
    case "branch":
      return has(/^-\w*D/) ? "git branch -D" : undefined;
    case "stash":
      return has(/^(?:drop|clear)$/) ? "git stash drop" : undefined;
    default:
      return undefined;
  }
}

function findRisk(name: string, args: Word[]): string | undefined {
  if (name === "find" && args.some(({ text }) => text === "-delete")) return "find -delete";
  const exec = args.findIndex(({ text }) => EXEC_FLAG.test(text));
  if (exec < 0) return undefined;
  const command = { words: args.slice(exec + 1), heredocs: [], writes: false };
  return riskOf(command) ?? (programOf(command)?.name === "rm" ? `${name} running rm` : undefined);
}

function riskOf(command: Command): string | undefined {
  const program = programOf(command);
  if (!program) return undefined;
  const { name, args } = program;
  if (RISKY_PROGRAMS.has(name) || name.startsWith("mkfs")) return name;
  if (name === "git") return gitRisk(args);
  if (name === "find" || name === "fd") return findRisk(name, args);
  if (name === "rm" && args.some(({ text }) => /^-\w*[rRf]|^--(?:force|recursive)$/.test(text)))
    return "rm -rf";
  return undefined;
}

/** Labels for the risky actions in a Bash command. */
export function risksInCommand(source: string): string[] {
  try {
    return [...new Set(parseShell(source).flatMap((command) => riskOf(command) ?? []))];
  } catch {
    return [UNPARSED];
  }
}
