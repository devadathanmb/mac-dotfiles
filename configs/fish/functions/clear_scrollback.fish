# Clear the visible screen AND the terminal emulator's scrollback buffer.
# Works in Herdr, iTerm2, Ghostty, and any terminal that supports ANSI ED 3
# (\e[3J = erase saved lines). Triggered by ctrl-alt-k (which cmd-k sends in Herdr).
function clear_scrollback
    # \e[H  — move cursor to top-left
    # \e[2J — clear the visible screen
    # \e[3J — tell the terminal emulator to erase its scrollback buffer. This goes
    #         last because \e[2J can push the visible screen into the scrollback.
    printf '\e[H\e[2J\e[3J'
    commandline --function repaint
end
