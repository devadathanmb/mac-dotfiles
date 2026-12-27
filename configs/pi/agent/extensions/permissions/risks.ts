import { type Command, parseShell, programOf, withNested, type Word } from "./shell.ts";

/** Programs that ask first in ask mode. aws and nc match permissions.ask in Claude Code. */
const RISKY_PROGRAMS = new Set(["aws", "dd", "diskutil", "doas", "nc", "shred", "sudo"]);

/** Flags that run the rest of the arguments as a command. fd also takes them in a group, as in "-Hx". */
const EXEC_FLAGS = { find: /^-(?:exec|execdir|ok|okdir)$/, fd: /^(?:-\w*[xX]|--exec(?:-batch)?)$/ };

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
      if (has(/^(?:-\w*f|--force|\+)/)) return "git push --force";
      return has(/^(?:-\w*d\w*|--(?:delete|mirror|prune)|:.+)$/) ? "git push --delete" : undefined;
    case "reset":
      return has(/^--hard$/) ? "git reset --hard" : undefined;
    case "clean":
      return has(/^(?:-\w*f|--force)/) ? "git clean" : undefined;
    case "checkout":
      return has(/^(?:--|\.|-f|--force)$/) ? "git checkout of files" : undefined;
    case "switch":
      return has(/^(?:-\w*f\w*|--force|--discard-changes)$/) ? "git switch --force" : undefined;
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

function findRisk(name: "find" | "fd", args: Word[]): string | undefined {
  if (name === "find" && args.some(({ text }) => text === "-delete")) return "find -delete";
  const commands = args.flatMap(({ text }, index) =>
    EXEC_FLAGS[name].test(text)
      ? withNested({ words: args.slice(index + 1), heredocs: [], writes: false })
      : [],
  );
  const risk = commands.map(riskOf).find(Boolean);
  const removes = commands.some((command) => programOf(command)?.name === "rm");
  return risk ?? (removes ? `${name} running rm` : undefined);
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

const EFFECTS: Record<string, string> = {
  aws: "acts on your AWS account",
  dd: "writes straight to files or disks",
  diskutil: "can change or erase disks",
  doas: "runs with administrator rights",
  nc: "opens a network connection",
  shred: "overwrites files so they cannot be recovered",
  sudo: "runs with administrator rights",
  "rm -rf": "deletes files permanently",
  "git push --force": "can overwrite commits on the remote",
  "git push --delete": "can delete branches on the remote",
  "git reset --hard": "discards uncommitted changes",
  "git clean": "deletes untracked files",
  "git checkout of files": "can discard uncommitted changes",
  "git switch --force": "discards uncommitted changes",
  "git restore": "discards uncommitted changes",
  "git branch -D": "deletes a branch even if it is not merged",
  "git stash drop": "deletes stashed changes",
  "find -delete": "deletes everything it finds",
  "find running rm": "deletes everything it finds",
  "fd running rm": "deletes everything it finds",
  [UNPARSED]: "may do anything",
};

/** What the risky action behind a label does. */
export const effectOf = (label: string): string | undefined =>
  label.startsWith("mkfs") ? "erases a disk" : EFFECTS[label];

/** Labels for the risky actions in a Bash command. */
export function risksInCommand(source: string): string[] {
  try {
    return [...new Set(parseShell(source).flatMap((command) => riskOf(command) ?? []))];
  } catch {
    return [UNPARSED];
  }
}
