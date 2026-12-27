import { gitCommand, risksInCommand, UNPARSED } from "./risks.ts";
import { type Command, parseShell, programOf } from "./shell.ts";

/** Programs that only read or print, unless they get one of the flags in WRITE_ARGUMENTS. */
const READERS = new Set(
  `: [ [[ awk basename bat cat cd cmp column comm cut date df diff dirname du echo egrep eza false
  fd fgrep file find grep head hostname id jq less ls md5 more nl paste popd printenv printf ps
  pushd pwd read readlink realpath research rev rg sed seq set shasum sleep sort stat strings tail
  test tr tree true type uname uniq wc which whoami xxd yq`.split(/\s+/),
);

/** Shell keywords the parser leaves in front of a command, or alone. */
const KEYWORDS = new Set(["break", "case", "continue", "done", "esac", "fi", "for", "}"]);

const WRITE_ARGUMENTS: Record<string, RegExp> = {
  awk: /[>|]|system\s*\(|^-[fi]|^--(?:file|include)/,
  fd: /^(?:-\w*[xX]|--exec)/,
  find: /^-(?:delete|exec|execdir|ok|okdir|fls|fprint)/,
  less: /^(?:-[oO]|--log-file)/i,
  rg: /^--(?:pre|hostname-bin)(?:=|$)/,
  // Besides its options, sed's "w" command writes, as in "/x/w file" and "s/a/b/w file".
  sed: /^(?:-[a-zA-Z]*[fi]|--(?:in-place|file))|(?:^|[^a-zA-Z\\])[gpmIi\d]*w\s+\S/,
  sort: /^(?:-\w*o|--output)/,
  tree: /^-o/,
  // The letters after -o and -p name a format.
  yq: /^(?:-[^\Wop]*[is]|--(?:inplace|split))/,
};

/** Programs that write to their second file argument. */
const COPIERS = new Set(["uniq", "xxd"]);

const GIT_READERS = new Set(
  `blame cat-file check-ignore describe diff diff-tree for-each-ref grep log ls-files ls-remote
  ls-tree merge-base name-rev rev-list rev-parse shortlog show status version`.split(/\s+/),
);

/** Git subcommands that read when all their arguments look like this. */
const GIT_LISTS: Record<string, RegExp> = {
  branch:
    /^(?:-[arv]+|--(?:all|remotes|list|show-current|contains|merged|no-merged|sort=.*|format=.*))$/,
  config: /^(?:-l|--list|--get.*|get|list|--global|--local|[\w-]+\.[\w.-]+)$/,
  remote: /^(?:-v|--verbose|show|get-url|origin|upstream)$/,
  stash: /^(?:list|show|-p|stash@.*)$/,
  tag: /^(?:-l|--list|--sort=.*)$/,
  worktree: /^list$/,
};

/** Subcommands that read, for programs with many. */
const LISTS: Record<string, RegExp> = {
  brew: /^(?:info|list|ls|outdated|search)$/,
  gh: /^(?:search|status|(?:issue|pr|release|repo|run|workflow) (?:checks|diff|list|status|view))$/,
  mise: /^(?:current|ls|outdated|where|which)$/,
  npm: /^(?:info|list|ls|outdated|view|why)$/,
  pnpm: /^(?:info|list|ls|outdated|view|why)$/,
};

/** Flags that make "git branch" and "git tag" list, whatever patterns or commits follow. */
const GIT_LIST_FLAG = /^(?:-l|--(?:list|contains|no-contains|merged|no-merged|points-at))$/;

function readsGit(name: string, args: string[]): boolean {
  if (args.some((arg) => arg.startsWith("--output"))) return false;
  if (GIT_READERS.has(name)) return true;
  if ((name === "branch" || name === "tag") && GIT_LIST_FLAG.test(args[0] ?? "")) return true;
  // A second dotted word is a value to store, as in "git config user.name john.doe".
  if (name === "config" && args.filter((arg) => /^[^-].*\./.test(arg)).length > 1) return false;
  const list = GIT_LISTS[name];
  if (!list || !args.every((arg) => list.test(arg))) return false;
  // "git stash" alone saves changes, and "git config key" alone reads one.
  return name !== "stash" || args.length > 0;
}

/** A label for a command that may change something, or nothing for one that only reads. */
function changeOf(command: Command): string | undefined {
  const [first, second] = command.words.map(({ text }) => text);
  // "command -v name" looks a program up instead of running it.
  const program =
    first === "command" && /^-[vV]$/.test(second ?? "") ? undefined : programOf(command);
  if (!program || KEYWORDS.has(program.name))
    return command.writes ? "writing to a file" : undefined;

  const { name } = program;
  const args = program.args.map(({ text }) => text);
  const label = () => {
    if (args.length === 1 && /^--(?:help|version)$/.test(args[0]!)) return undefined;
    if (name === "git") {
      const git = gitCommand(program.args);
      return readsGit(git.name, git.args) ? undefined : `git ${git.name}`;
    }
    const list = LISTS[name];
    if (list) {
      const words = args.filter((arg) => !arg.startsWith("-"));
      const group = words.slice(0, name === "gh" ? 2 : 1).join(" ");
      return list.test(group) || list.test(words[0] ?? "") ? undefined : `${name} ${group}`.trim();
    }
    if (!READERS.has(name) || args.some((arg) => WRITE_ARGUMENTS[name]?.test(arg))) return name;
    const files = args.filter((arg) => !/^(?:-.+|\d+|0x[\da-f]+)$/i.test(arg));
    return COPIERS.has(name) && files.length > 1 ? name : undefined;
  };
  return label() ?? (command.writes ? "writing to a file" : undefined);
}

/**
 * Labels for what a Bash command may change, risks first. Unknown programs count as changes, so a
 * command without labels only reads.
 */
export function changesInCommand(source: string): string[] {
  const risks = risksInCommand(source);
  if (risks.includes(UNPARSED)) return risks;
  const changes = parseShell(source).flatMap((command) => changeOf(command) ?? []);
  return [...new Set([...risks, ...changes])];
}
