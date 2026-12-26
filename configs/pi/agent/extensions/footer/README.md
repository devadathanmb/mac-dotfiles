# Pi footer

Two rows below the input, in a fixed palette (`format.ts`) that does not follow the theme.

- **Left:** model and thinking level, context use, prompt-cache hit ratio, cost and session age;
  then the directory, branch, ahead/behind counts and changed lines against `HEAD`.
- **Right:** the provider's quota windows with their reset times. A meter turns yellow or red when
  it is nearly full, or when use runs ahead of an even pace through the window.
- **Below:** other extensions' statuses, such as the permission mode.

`?` means Pi does not know the context size yet, such as right after a compaction. Untracked files
set the `*` marker but do not count as changed lines. On narrow terminals the left side shortens
first.

Git status and quota refresh after every turn, and every 30 seconds for changes made outside Pi.
Drawing never starts a process or a request.

## Quota

`limits.ts` turns provider data into common limit windows, and `usage.ts` keeps the latest ones per
provider, model and endpoint. `/usage` refreshes them and explains what is missing.

| Source | Data |
| --- | --- |
| ChatGPT login | `chatgpt.com/backend-api/wham/usage`, `x-codex-*` headers and `codex.rate_limits` events |
| Claude login | `api.anthropic.com/api/oauth/usage` (undocumented) and `anthropic-ratelimit-unified-*` headers |
| API keys | Request and token rate-limit headers, labeled `req` and `tok`: these are not a plan's allowance |

The endpoints are polled at most once a minute, less often after errors, and only with Pi's own OAuth
login for that provider's official host. API keys are never sent to them.

OpenAI rejects the "Sign in with ChatGPT" login of the `openai` provider at the usage endpoint
([openai/codex#54219](https://github.com/openai/codex/issues/54219)). The footer then links to the
usage page instead.

## Prompt cache

The ratio is cache reads divided by all prompt tokens, over the selected model's successful answers on
the active branch. `miss` means the latest answer neither read nor wrote the cache. Pi's own
`notices.cacheMisses` setting reports what a miss cost.

## Code

- `index.ts`: connects Pi's events to the parts below.
- `footer.ts`: the component; refreshes Git and quota, and draws the rows.
- `segments.ts`: each part's text, from its most complete version to its shortest.
- `layout.ts`: picks the versions that fit and aligns the two sides.
- `usage.ts`, `limits.ts`: provider quota.
- `cache.ts`: prompt-cache ratio.
- `commands.ts`: `/usage`.
- `git.ts`, `format.ts`, `json.ts`: helpers.

`configs/pi/scripts/check.sh` type-checks and tests the extension with made-up provider data.
