# Permissions

Blocks access to secrets in every mode, and asks before risky commands in ask mode.

| Mode | Secrets | Risky commands |
| --- | --- | --- |
| `bypass` (default) | Blocked | Run |
| `ask` | Blocked | Ask: once, for the session, or deny |

`Ctrl+Alt+G` or `/permissions` switches modes. The mode lasts until Pi exits;
start with `PI_PERMISSION_MODE=ask pi` to begin in ask mode.

- `secrets.ts`: the secret paths, and how commands and file tools are matched to them.
  Keep them in step with `permissions.deny` in `configs/claude/settings.json`.
  A `.env` file can be loaded (`source .env`, `--env-file .env`) but not read.
- `risks.ts`: what ask mode asks about.
- `shell.ts`: splits a Bash script into commands and words, including scripts passed to
  `bash -c`, `eval` and heredocs.

This stops an agent from reading secrets by accident. It is not a sandbox: a
script file, a recursive search of a parent folder, or a program that loads its
own credentials is not inspected. Commands you type with `!` are not checked.

`configs/pi/scripts/check.sh` type-checks and tests the extension.
