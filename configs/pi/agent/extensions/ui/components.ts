import {
  type Component,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";

/** Draws a component behind a marker and aligns its other lines under the first. */
export class Marked implements Component {
  private readonly marker: string;
  readonly child: Component;
  private cache: { source: readonly string[]; lines: string[] } | undefined;

  constructor(marker: string, child: Component) {
    this.marker = marker;
    this.child = child;
  }

  render(width: number): readonly string[] {
    const indent = visibleWidth(this.marker);
    const source = this.child.render(Math.max(1, width - indent));
    // Pi skips redrawing a row that returns the same array.
    if (this.cache?.source === source) return this.cache.lines;
    const first = source.findIndex((line) => visibleWidth(line.trim()) > 0);
    const lines =
      first < 0
        ? []
        : source
            .slice(first)
            .map((line, index) => (index ? " ".repeat(indent) : this.marker) + line);
    this.cache = { source, lines };
    return lines;
  }

  invalidate(): void {
    this.cache = undefined;
    this.child.invalidate();
  }
}

/** Styled lines that are either cut or wrapped to the available width. */
export class Lines implements Component {
  private readonly source: string[];
  private readonly wrap: boolean;
  private cache: { width: number; lines: string[] } | undefined;

  constructor(source: string[], { wrap }: { wrap: boolean }) {
    this.source = source;
    this.wrap = wrap;
  }

  render(width: number): readonly string[] {
    if (this.cache?.width !== width) {
      const lines = this.wrap
        ? this.source.flatMap((line) => wrapTextWithAnsi(line, width))
        : this.source.map((line) => truncateToWidth(line, width, "…"));
      this.cache = { width, lines };
    }
    return this.cache.lines;
  }

  invalidate(): void {
    this.cache = undefined;
  }
}
