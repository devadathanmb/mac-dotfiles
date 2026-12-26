---
description: Review uncommitted changes, or a commit, range or PR
argument-hint: "[target] [focus]"
---
Review a code change and report problems. Do not edit anything.

Target and focus: ${@:-the uncommitted changes, including untracked files}

1. Read the whole diff. If the target is a PR, use `gh pr view` and `gh pr diff`. If there are no uncommitted changes and no target was given, review the last commit and say so.
2. Read the code around the change: callers, tests, and the types and config it relies on. A diff alone hides most bugs.
3. Look for wrong behavior, missed edge cases, security problems, lost data, broken callers, and tests that would pass without the change. Then look for needless complexity and for code that repeats an existing helper.
4. Check each finding against the code before you report it. Drop what you cannot support, and style that a formatter or linter handles.

List findings with the most serious first. For each, give `path:line`, what goes wrong and when, and the fix. Mark any you could not confirm. If you found nothing, say so and name what you did not check.
