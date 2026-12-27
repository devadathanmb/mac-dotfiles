import { stripVTControlCharacters } from "node:util";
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

/** Text without anything that could move the cursor or restyle the terminal. Keeps line breaks. */
export const printable = (text: string) =>
  stripVTControlCharacters(text)
    .replaceAll("\t", "   ")
    .replace(/[\x00-\x09\x0b-\x1f\x7f]/g, "");

/** A styled line. A background is drawn across the full width, not just behind the text. */
export type Line = string | { text: string; background: (text: string) => string };

/**
 * Lines that are either cut or wrapped to the available width. Pass a function for lines that
 * outlive a theme change: Pi invalidates components then, and the lines are made again.
 */
export class Lines implements Component {
  private readonly source: Line[] | (() => Line[]);
  private readonly wrap: boolean;
  private cache: { width: number; lines: string[] } | undefined;

  constructor(source: Line[] | (() => Line[]), { wrap }: { wrap: boolean }) {
    this.source = source;
    this.wrap = wrap;
  }

  render(width: number): readonly string[] {
    if (this.cache?.width !== width) {
      const fit = (text: string) =>
        this.wrap ? wrapTextWithAnsi(text, width) : [truncateToWidth(text, width, "…")];
      const source = typeof this.source === "function" ? this.source() : this.source;
      const lines = source.flatMap((line) => {
        if (typeof line === "string") return fit(line);
        // The padding is drawn apart, so a style left open by a wrapped line does not reach it.
        return fit(line.text).map(
          (part) =>
            line.background(part) +
            line.background(" ".repeat(Math.max(0, width - visibleWidth(part)))),
        );
      });
      this.cache = { width, lines };
    }
    return this.cache.lines;
  }

  invalidate(): void {
    this.cache = undefined;
  }
}
