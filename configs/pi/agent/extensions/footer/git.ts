import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { clean } from "./format.ts";

export interface GitStatus {
  branch: string;
  dirty: boolean;
  ahead: number;
  behind: number;
  added: number;
  removed: number;
}

export const NO_GIT: GitStatus = {
  branch: "",
  dirty: false,
  ahead: 0,
  behind: 0,
  added: 0,
  removed: 0,
};

export function parseStatus(stdout: string): Omit<GitStatus, "added" | "removed"> {
  const [header = "", ...files] = stdout.trimEnd().split("\n");
  const [branch = ""] = header.slice(3).split(/\.\.\.| \[/);
  return {
    branch: clean(branch.replace(/^(No commits yet on |Initial commit on )/, "")),
    dirty: files.some(Boolean),
    ahead: Number(header.match(/ahead (\d+)/)?.[1] ?? 0),
    behind: Number(header.match(/behind (\d+)/)?.[1] ?? 0),
  };
}

export function parseNumstat(stdout: string): Pick<GitStatus, "added" | "removed"> {
  const total = { added: 0, removed: 0 };
  for (const row of stdout.split("\n")) {
    // Binary files report "-" instead of a count.
    const [added, removed] = row.split("\t");
    total.added += Number(added) || 0;
    total.removed += Number(removed) || 0;
  }
  return total;
}

export async function readGitStatus(pi: ExtensionAPI, cwd: string): Promise<GitStatus> {
  const git = (...args: string[]) =>
    pi.exec("git", ["--no-optional-locks", ...args], {
      cwd,
      timeout: 2500,
      maxBuffer: 1024 * 1024,
    });
  const status = await git("status", "--porcelain=v1", "--branch", "--untracked-files=normal");
  if (status.code !== 0) return NO_GIT;
  const diff = await git("diff", "--no-ext-diff", "--numstat", "HEAD", "--");
  return { ...parseStatus(status.stdout), ...parseNumstat(diff.code === 0 ? diff.stdout : "") };
}
