# Permissions

Blocks access to secrets in every mode, and controls what else needs your approval.

| Mode | Secrets | Edits | Commands |
| --- | --- | --- | --- |
| `bypass` (default) | Blocked | Run | Run |
| `ask` | Blocked | Run | Risky ones ask |
| `plan` | Blocked | Blocked | Any that may change something ask |

- `Ctrl+Alt+G` cycles the modes, and `/permissions [mode]` picks one.
- `/plan [task]` enters plan mode and starts on the task; `/plan` alone also leaves it.
- `pi --plan` or `PI_PERMISSION_MODE=ask pi` starts in a mode. It lasts until Pi exits, and Pi
  processes started from the session inherit it.

An approval counts once or for the session, and only for the mode it was given in. A denial can include
a reason, which the model gets.

In plan mode the model gets rules in its system prompt and a `present_plan` tool, which shows the plan
and asks you to approve it. Approving leaves plan mode, and the model starts on the work. MCP tools
also ask, unless their server marks them as read-only.

- `index.ts`: the modes, their commands, and the check before each tool call.
- `prompt.ts`: the question shown for approvals, in the theme's colors.
- `plan.ts`: the plan tool and rules.
- `secrets.ts`: the secret paths, and how commands and file tools are matched to them.
  Keep them in step with `permissions.deny` in `configs/claude/settings.json`.
  A `.env` file can be loaded (`source .env`, `--env-file .env`) but not read.
- `risks.ts`: what ask mode asks about.
- `readonly.ts`: which commands only read, for plan mode. Unknown programs ask.
- `shell.ts`: splits a Bash script into commands and words, including scripts passed to
  `bash -c`, `eval`, heredocs and herestrings.

This stops an agent from reading secrets or changing files by accident. It is not a sandbox: a
script file, a recursive search of a parent folder, or a program that loads its
own credentials is not inspected. Commands you type with `!` are not checked.

`configs/pi/scripts/check.sh` type-checks and tests the extension.
