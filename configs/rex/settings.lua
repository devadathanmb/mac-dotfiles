-- Rex keeps appearance and terminal settings in the app rather than in this
-- file, so this action sets them. Run "Apply Settings" from the command palette
-- on a new Mac or after editing it. It needs an open Rex window.

local values = {
  -- Font
  { "terminal.typography.font", "Maple Mono NF" },
  { "terminal.typography.style", "Regular" },
  { "terminal.typography.size", 16.8 },
  { "terminal.typography.line_height", 12 },
  { "terminal.advanced_fonts.character_spacing", "-3%" },
  { "terminal.advanced_fonts.ligatures", true },

  -- Colors: the theme is imported below and tints the interface. The black
  -- terminal background comes from configs/fish/conf.d/00-rex.fish.
  { "interface.appearance.scheme", "dark" },
  -- Glass turns the theme's tint gray.
  { "interface.appearance.style", "classic" },
  { "interface.appearance.tint", true },
  { "themes.dark.extended_palette", false },
  { "terminal.colors.contrast", false },
  { "terminal.colors.palette", false },
  { "terminal.colors.bold_bright", "off" },
  { "terminal.colors.display_p3", false },

  -- Cursor
  { "terminal.cursor.style", "bar" },
  { "terminal.cursor.blink", "normal" },
  { "terminal.cursor.shaders", true },
  { "terminal.cursor.shader", "warp" },

  -- Shell and keyboard
  { "terminal.shell.command", "/opt/homebrew/bin/fish --login --interactive" },
  { "terminal.keyboard.option", "left_sends_alt" },

  -- Tabs: above the panes
  { "interface.toolbar.layout", "above" },
  { "interface.tabs.color", "active_tabs" },
  { "interface.tabs.shell_icon_theme", "default" },
  { "interface.tabs.count", 3 },

  -- Panes: rounded, with no title bar since the tab already shows the title
  { "interface.panes.density", "comfortable" },
  { "interface.panes.headers", "on_hover" },
  { "interface.pane_padding.horizontal", 12 },
  { "interface.pane_padding.vertical", 8 },
  { "interface.inactive_panes.surface_opacity", 100 },
  { "interface.active_panes.active_border", true },
  { "interface.active_panes.active_border_color", "blue" },
  { "interface.active_panes.active_border_opacity", 50 },
  { "interface.active_panes.active_border_animation", "move" },

  -- Motion and closing
  { "interface.animation.style", "natural" },
  { "terminal.scrolling.smooth", true },
  { "terminal.resizing.smooth", true },
  { "terminal.selection.corners", true },
  { "interface.undo_close.confirm", "never" },
}

rex.action{
  name = "apply_settings",
  title = "Apply Settings",
  description = "Set the font, theme, cursor, shell, tab, and pane options from settings.lua.",
  keywords = "mac-dots font theme",
  run = function()
    -- Importing also selects the theme, and doesn't duplicate it.
    rex.client.queue("client.theme.import", {
      path = os.getenv("HOME") .. "/.config/rex/themes/GitHub Dark Navy",
    })
    for _, item in ipairs(values) do
      rex.client.queue("client.setting." .. item[1], { value = item[2] })
    end
    rex.client.queue("client.update.set_automation", { level = "download" })
  end,
}
