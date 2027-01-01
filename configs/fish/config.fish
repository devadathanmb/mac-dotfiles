# Tide starts a noninteractive Fish for each prompt. It inherits the
# initialized environment and restores the parent PATH before rendering.
if not status is-interactive; and set -q _tide_status
    return
end

fish_add_path --global --path --append ~/.docker/bin

if status is-interactive
    set -g fish_greeting
    set -g fish_key_bindings fish_vi_key_bindings
    # ctrl-l keeps Fish's default: clear the screen and keep the scrollback.
    # ctrl-alt-k also erases the scrollback. Herdr sends it for cmd-k.
    for mode in insert default visual
        bind --mode $mode ctrl-alt-k clear_scrollback
    end
end

# Load custom configuration
source ~/.config/fish/custom/env.fish
source ~/.config/fish/custom/options.fish
source ~/.config/fish/custom/aliases/general.fish
source ~/.config/fish/custom/functions/git.fish
source ~/.config/fish/custom/external_tool_configs.fish
