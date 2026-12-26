function upgrade-agents --description 'Upgrade mise-managed coding agents and check the Pi extensions'
    mise upgrade agy \
        npm:@anthropic-ai/claude-code \
        npm:@earendil-works/pi-coding-agent \
        npm:@openai/codex \
        npm:@opencode/cli $argv
    or return

    # Pi releases can change the extension API, so test our extensions against the new version.
    set -l output (bash (path resolve ~/.pi/agent)/../scripts/check.sh 2>&1)
    if test $status -ne 0
        printf '%s\n' $output >&2
        echo "upgrade-agents: the Pi extensions do not work with this version of Pi." >&2
        return 1
    end
    echo "Pi extensions: type checks and tests pass."
end
