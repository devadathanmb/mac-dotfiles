# Execution Rules

- In shell commands, prefer `fd` over `find` and `rg` over `grep`
- Keep tool output small: use flags (`--stat`, `--name-only`, `-n`, `rg -l`, `-A/-B`), filters, and `Read` offset/limit for large files. If the output's shape is unknown (e.g., container logs), read a short tail first, then query the relevant range or pattern
- Chain predictable shell follow-ups into one command (`git status --short && git diff --stat`)
- Check local code and docs before searching the web
- Before adding a dependency, audit it and tell the user what you found: the publisher and repository, whether it is maintained (recent commits and releases, archived or not, open issues), who else relies on it, install scripts, its own dependencies, its license, and the size it adds. Install it only after that
- Use `agent-python` (uv-managed Python for agents, not `python`/`python3`) for one-off data processing, HTTP requests, or multi-step parsing and conditional logic—not for tasks handled by a single tool call or simple shell command. Prefer its installed libraries where applicable: `pandas`, `numpy`, `ruamel.yaml` (not `yaml`), `httpx2`, `beautifulsoup4`, `plotly`, `pymupdf`, `Pillow`
- In a JavaScript REPL, write `agent-python` code to a temp file with ``write(path, String.raw`…`)`` and run `agent-python -I <path>`, not `-c` or a heredoc. The Python must not contain a backtick or `${`, which end or interpolate the template
- Use `run_in_background` only when expected runtime exceeds ~30s, not based on timeout limits; otherwise run in foreground
