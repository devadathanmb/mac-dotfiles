-- Rex configuration
-- Docs: https://www.superlogical.com/rex/docs/customize/config
-- Apply changes with: rex config reload
--
-- Only differences from Rex's defaults are listed.

require("settings")

-- Tabs (same as Ghostty and Herdr)
rex.bind("cmd+h", "client.tab.previous")
rex.bind("cmd+l", "client.tab.next")
rex.bind("cmd+shift+h", "client.tab.move.backward")
rex.bind("cmd+shift+l", "client.tab.move.forward")
rex.bind("f2", "client.tab.rename")

-- Panes: focus, move, and resize with vim directions (same as Herdr)
local directions = { h = "left", j = "down", k = "up", l = "right" }
for key, direction in pairs(directions) do
  rex.bind("cmd+alt+" .. key, "pane.focus", { direction = direction })
  rex.bind("cmd+alt+shift+" .. key, "pane.move", { direction = direction })
  rex.bind("ctrl+cmd+" .. key, "pane.resize", { direction = direction })
  -- Ghostty's default resize keys
  rex.bind("ctrl+cmd+" .. direction, "pane.resize", { direction = direction })
end
rex.bind("ctrl+cmd+=", "pane.balance")
rex.bind("cmd+j", "pane.focus_next")

-- Sessions (Herdr's spaces)
rex.bind("cmd+alt+]", "session.next")
rex.bind("cmd+alt+[", "session.previous")
rex.bind("shift+f2", "session.rename")

-- Window
rex.bind("alt+f", "client.window.fullscreen.toggle")
-- shift+cmd+s switches between the sidebar and tabs on top.
rex.bind("cmd+b", "client.sidebar.toggle")
rex.bind("cmd+;", "client.palette.toggle")

-- Terminal
rex.bind("cmd+shift+y", "pane.copy_mode.enter")
-- Clears the screen and scrollback. This replaces Change Session, which cmd+p
-- (Go to Anything) also covers.
rex.bind("cmd+k", "com.superlogical.terminal.clear")
-- Pass alt+arrows through to programs, as Ghostty does. "rex keymap" warns that
-- nothing is bound to them because it doesn't know the app's own defaults.
rex.unbind("alt+left")
rex.unbind("alt+right")
