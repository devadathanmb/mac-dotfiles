import {
  CustomEditor,
  type ExtensionAPI,
  type ExtensionUIContext,
} from "@earendil-works/pi-coding-agent";

type EditorFactory = NonNullable<Parameters<ExtensionUIContext["setEditorComponent"]>[0]>;

const PROMPT = "❯ ";

/** Pi's editor with a prompt in its left padding, so text and mouse positions stay aligned. */
export class PromptEditor extends CustomEditor {
  constructor(...[tui, theme, keybindings]: Parameters<EditorFactory>) {
    super(tui, theme, keybindings, { paddingX: PROMPT.length });
  }

  /** Pi applies its padding setting to every editor, which may leave no room for the prompt. */
  override setPaddingX(padding: number): void {
    super.setPaddingX(Math.max(PROMPT.length, padding));
  }

  override render(width: number): string[] {
    const [border = "", first = "", ...rest] = super.render(width);
    const hasRoom = first.startsWith(" ".repeat(PROMPT.length));
    return [border, hasRoom ? PROMPT + first.slice(PROMPT.length) : first, ...rest];
  }
}

export function registerEditor(pi: ExtensionAPI): void {
  pi.on("session_start", (_event, ctx) => {
    ctx.ui.setEditorComponent((...args) => new PromptEditor(...args));
  });
}
