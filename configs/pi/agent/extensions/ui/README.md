# UI

Compact, Claude Code-style presentation for Pi.

- **Tool rows** (`rows.ts`, `tools.ts`): one `● Title(detail)` line with the result under `⎿`.
  Output is cut to a short preview; `Ctrl+O` or a click expands it.
  The dot is gray while a call runs, green on success, and red on failure. Calls over a second show their time.
- **Diffs** (`diff.ts`): edits are always shown, with syntax colors from Pi's bundled highlighter.
  Changed lines sit on the theme's `toolSuccessBg` and `toolErrorBg`, with changed words marked in
  a stronger tint. Highlighting only sees the lines in the diff, so one that starts inside a
  multi-line string or comment can be colored as code.
- **New files** (`tools.ts`): a Write row shows the first lines of the file, numbered and highlighted.
- **Header** (`header.ts`): version and the main keys.
- **Input** (`editor.ts`): Pi's editor with a `❯` prompt.
- **Working indicator** (`working.ts`): a pulsing glyph with the time, output tokens and thinking of
  the run. Tokens are estimated from the streamed text until the provider reports the real count.
  While a prompt waits for you it says so, and the clock stops.
  Runs of 30 seconds or more leave `✻ Worked for 1m 6s` in the transcript; the model never sees it.

The `claude-code` theme in `configs/pi/agent/themes` supplies Claude Code's dark palette;
the extension only uses theme colors, so it works with any theme.

Rendering goes through `pi.registerToolRenderer()`, so tools run exactly as Pi ships them.
To restyle a tool, add a presenter to `tools.ts`. Tools without one, such as MCP tools,
keep their own renderer inside the same frame.

`configs/pi/scripts/check.sh` type-checks and tests the extension.
