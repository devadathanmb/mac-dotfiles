# Clear the visible screen AND the terminal emulator's scrollback buffer.
# Works in Herdr, iTerm2, Ghostty, and any terminal that supports ANSI ED 3
# (\e[3J = erase saved lines). Triggered by ctrl-l (which cmd-k sends in Herdr).
function clear_scrollback
    # \e[3J — tell the terminal emulator to erase its scrollback buffer
    # \e[H  — move cursor to top-left
    # \e[2J — clear the visible screen
    printf '\e[3J\e[H\e[2J'
    commandline --function repaint
end
