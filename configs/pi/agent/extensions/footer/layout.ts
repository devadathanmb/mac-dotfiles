import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

const MARGIN = "  ";
const GAP = 2;

const fits = (left: string, right: string, width: number) =>
  visibleWidth(left) + (right ? visibleWidth(right) + GAP : 0) <= width;

function joinRow(left: string, right: string, width: number): string {
  const available = width - 2 * MARGIN.length;
  if (available <= 0) return "";
  const rightWidth = visibleWidth(right);
  if (!right || rightWidth + GAP >= available) return truncateToWidth(MARGIN + left, width, "…");
  const cut = truncateToWidth(left, available - rightWidth - GAP, "…");
  return MARGIN + cut + " ".repeat(available - visibleWidth(cut) - rightWidth) + right;
}

/**
 * Lay out rows with left and right parts, choosing the most complete versions that fit.
 * Options run from most complete to shortest. The left parts give way before the right ones,
 * which share one version so that their columns stay aligned.
 */
export function layoutRows(
  width: number,
  leftOptions: string[][],
  rightOptions: string[][],
): string[] {
  const available = width - 2 * MARGIN.length;
  let rows: { left: string; right: string }[] = [];
  for (const rights of rightOptions) {
    rows = leftOptions.map((options, index) => {
      const right = rights[index] ?? "";
      return {
        left: options.find((left) => fits(left, right, available)) ?? options.at(-1) ?? "",
        right,
      };
    });
    if (rows.every(({ left, right }) => fits(left, right, available))) break;
  }
  return rows.map(({ left, right }) => joinRow(left, right, width));
}
