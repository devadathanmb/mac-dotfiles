# Run before plugins and config.fish to minimize the navy flash on new tabs.
# Rex colors its interface from the theme's background and cursor, so configs/rex
# uses a near-black navy and a deep blue there. Give the terminal itself Ghostty's black background
# and blue cursor instead. Repeat at every prompt because full-screen programs can
# reset them when they exit.
if status is-interactive; and test "$TERM_PROGRAM" = rex
    function __rex_terminal_colors --on-event fish_prompt
        printf '\e]11;#000000\a\e]12;#71b7ff\a'
    end
    __rex_terminal_colors
end
