# Execution Rules

- In shell commands, prefer `fd` over `find` and `rg` over `grep`
- Keep tool output small: use flags (`--stat`, `--name-only`, `-n`, `rg -l`, `-A/-B`), filters, and `read` offset/limit for large files. If the output's shape is unknown (e.g., container logs), read a short tail first, then query the relevant range or pattern
- Chain predictable shell follow-ups into one command (`git status --short && git diff --stat`)
- Check local code and docs before searching the web
- Before adding a dependency, audit it and tell the user what you found: the publisher and repository, whether it is maintained (recent commits and releases, archived or not, open issues), who else relies on it, install scripts, its own dependencies, its license, and the size it adds. Install it only after that
- Use `agent-python` (uv-managed Python for agents, not `python`/`python3`) for one-off data processing, HTTP requests, or multi-step parsing and conditional logic—not for tasks handled by a single tool call or simple shell command. Prefer its installed libraries where applicable: `pandas`, `numpy`, `ruamel.yaml` (not `yaml`), `httpx2` (not `httpx`), `beautifulsoup4`, `plotly`, `pymupdf`, `Pillow`
- In `codemode`, write `agent-python` code to a temp file with ``tools.write({ path, content: String.raw`…` })`` and run `agent-python -I <path>` with `tools.bash`, not `-c` or a heredoc. The Python must not contain a backtick or `${`, which end or interpolate the template
- Run commands in the foreground; `bash` has no default timeout, so set `timeout` on anything that could hang. For commands expected to exceed ~30s, servers, and sub-agents, follow the `herdr-core` skill instead of using `&` or `nohup`
- Ask (with `ask_user_question`) only when ambiguity would materially change the result; resolve routine implementation choices yourself and finish the task
