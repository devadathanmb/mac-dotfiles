import { type Command, parseShell, programOf } from "./shell.ts";

/** Programs that ask first in ask mode. aws and nc match permissions.ask in Claude Code. */
const RISKY_PROGRAMS = new Set(["aws", "dd", "diskutil", "doas", "nc", "shred", "sudo"]);

function riskOf(command: Command): string | undefined {
  const program = programOf(command);
  if (!program) return undefined;
  const { name, args } = program;
  if (RISKY_PROGRAMS.has(name) || name.startsWith("mkfs")) return name;
  const flags = args.map(({ text }) => text).filter((text) => text.startsWith("-"));
  if (name === "rm" && flags.some((flag) => /^-\w*[rRf]|^--(?:force|recursive)$/.test(flag)))
    return "rm -rf";
  if (
    name === "git" &&
    args.some(({ text }) => text === "push") &&
    flags.some((flag) => /^(?:-\w*f|--force)/.test(flag))
  )
    return "git push --force";
  return undefined;
}

/** A label for the first risky action in a Bash command, if any. */
export function riskInCommand(source: string): string | undefined {
  try {
    return parseShell(source).map(riskOf).find(Boolean);
  } catch {
    return "a command that could not be parsed";
  }
}
