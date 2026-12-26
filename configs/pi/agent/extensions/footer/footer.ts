import type {
  ExtensionAPI,
  ExtensionContext,
  ReadonlyFooterDataProvider,
  SessionEntry,
  Theme,
} from "@earendil-works/pi-coding-agent";
import { type Component, truncateToWidth, type TUI } from "@earendil-works/pi-tui";
import { cacheUse } from "./cache.ts";
import { NO_GIT, readGitStatus } from "./git.ts";
import { layoutRows } from "./layout.ts";
import { locationOptions, sessionOptions, usageOptions } from "./segments.ts";
import type { UsageMonitor } from "./usage.ts";

/** Covers changes made outside Pi; Pi's own turns refresh the footer right away. */
const REFRESH_MS = 30_000;

function entryCost(entry: SessionEntry): number {
  const source = entry.type === "message" ? entry.message : entry;
  // Pi does not validate session files, and extensions may report usage without a cost.
  return "usage" in source ? (source.usage?.cost?.total ?? 0) : 0;
}

/** Two rows of session, directory and quota details, followed by other extensions' statuses. */
export class Footer implements Component {
  private readonly pi: ExtensionAPI;
  private readonly ctx: ExtensionContext;
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly data: ReadonlyFooterDataProvider;
  private readonly usage: UsageMonitor;
  private readonly timer: NodeJS.Timeout;
  private readonly stopWatchingBranch: () => void;
  private git = NO_GIT;
  private readingGit = false;
  private disposed = false;
  private session: { key: string; cost: number; branch: SessionEntry[] } | undefined;

  constructor(
    pi: ExtensionAPI,
    ctx: ExtensionContext,
    tui: TUI,
    theme: Theme,
    data: ReadonlyFooterDataProvider,
    usage: UsageMonitor,
  ) {
    this.pi = pi;
    this.ctx = ctx;
    this.tui = tui;
    this.theme = theme;
    this.data = data;
    this.usage = usage;
    this.stopWatchingBranch = data.onBranchChange(() => this.requestRender());
    this.timer = setInterval(() => this.refresh(), REFRESH_MS);
    this.timer.unref();
    this.refresh();
  }

  requestRender(): void {
    if (!this.disposed) this.tui.requestRender();
  }

  invalidate(): void {}

  dispose(): void {
    this.disposed = true;
    clearInterval(this.timer);
    this.stopWatchingBranch();
  }

  render(width: number): string[] {
    const { ctx, git, theme } = this;
    const { cost, branch } = this.readSession();
    const started = Date.parse(ctx.sessionManager.getHeader()?.timestamp ?? "");
    const session = sessionOptions(theme, {
      model: ctx.model,
      effort: this.pi.getThinkingLevel(),
      context: ctx.getContextUsage(),
      cache: cacheUse(branch, ctx.model),
      cost,
      elapsedSeconds: Math.max(0, Math.floor((Date.now() - started) / 1000)) || 0,
    });
    const location = locationOptions(theme, ctx.cwd, {
      ...git,
      branch: git.branch || this.data.getGitBranch() || "",
    });
    const usage = usageOptions(theme, this.usage.get(ctx.model), Date.now() / 1000);
    return [...layoutRows(width, [session, location], usage), ...this.statusLines(width)];
  }

  /** Update Git status and quota, which change without the footer being told. */
  refresh(): void {
    void this.refreshGit();
    void this.usage.poll(this.ctx);
    this.requestRender();
  }

  private async refreshGit(): Promise<void> {
    if (this.readingGit) return;
    this.readingGit = true;
    try {
      this.git = await readGitStatus(this.pi, this.ctx.cwd);
      this.requestRender();
    } catch {
      // A missing Git executable must not break the footer.
    } finally {
      this.readingGit = false;
    }
  }

  /** Cost covers the whole session, while cache use follows the active branch. */
  private readSession(): { cost: number; branch: SessionEntry[] } {
    const { sessionManager } = this.ctx;
    const entries = sessionManager.getEntries();
    const key = `${entries.length}:${sessionManager.getLeafId()}`;
    if (this.session?.key !== key) {
      const cost = entries.reduce((sum, entry) => sum + entryCost(entry), 0);
      this.session = { key, cost, branch: sessionManager.getBranch() };
    }
    return this.session;
  }

  private statusLines(width: number): string[] {
    const statuses = [...this.data.getExtensionStatuses()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, text]) => text.replace(/[\r\n\t]/g, " "));
    return statuses.length ? ["", truncateToWidth(`  ${statuses.join(" ")}`, width, "…")] : [];
  }
}
