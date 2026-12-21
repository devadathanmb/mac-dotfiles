import { View, div } from "gpui-kit";
import { checking, closeOverlay, focused, props, run, theme } from "herdr";

const motions = new Map([
  ["h", "left"], ["j", "down"], ["k", "up"], ["l", "right"],
  ["left", "left"], ["down", "down"], ["up", "up"], ["right", "right"],
  ["pageup", "page_up"], ["pagedown", "page_down"],
  ["0", "line_start"], ["$", "line_end"], ["G", "end"],
  ["ctrl-b", "page_up"], ["ctrl-f", "page_down"],
]);

export default class VimCopy extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.pendingG = false;

    if (checking()) return;
    this.overlay = props().overlay;
    const target = focused();
    this.terminal = target?.terminal;
    if (!this.terminal) {
      closeOverlay(this.overlay);
      return;
    }
    this.handle.focus();
    if (!target.selection) run("terminal.select", { terminal: this.terminal });
  }

  close() {
    if (this.terminal) run("terminal.clear_selection", { terminal: this.terminal });
  }

  onKey(event, cx) {
    const { alt, control, platform, shift } = event.modifiers;
    if (alt || platform) return;

    const letter = event.key.toLowerCase();
    const key = control ? `ctrl-${letter}` : shift && letter === "g" ? "G" : event.key;
    const repeatedG = this.pendingG && key === "g";
    this.pendingG = key === "g" && !repeatedG;
    cx.stop_propagation();

    const target = focused();
    if (!target || target.terminal !== this.terminal || ["escape", "q", "ctrl-c"].includes(key)) {
      closeOverlay(this.overlay);
      return;
    }

    const direction = repeatedG ? "home" : shift && key === "4" ? "line_end" : motions.get(key);
    if (direction && target.selection) {
      run("terminal.adjust_selection", { terminal: this.terminal, direction });
    } else if (key === "v") {
      const at = target.selection?.end ?? "cursor";
      run("terminal.select", { terminal: this.terminal, at });
    } else if (key === "y" || key === "enter") {
      if (target.selection) run("terminal.copy");
      closeOverlay(this.overlay);
    }
  }

  render() {
    const t = theme();
    return div().id("vim-copy").track_focus(this.handle).size_full().px(12).py(7)
      .bg(t.popover)
      .on_key_down((event, cx) => this.onKey(event, cx))
      .child(div().text_color(t.accent).text_size(12).font_semibold().child("Vim copy · Visual"))
      .child(div().text_color(t.muted).text_size(11).child("hjkl move · v re-anchor · gg/G ends · y yank · Esc exit"));
  }
}
