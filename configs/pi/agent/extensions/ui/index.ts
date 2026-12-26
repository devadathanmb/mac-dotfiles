import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerEditor } from "./editor.ts";
import { registerHeader } from "./header.ts";
import { toolRow } from "./rows.ts";
import { registerWorkingIndicator } from "./working.ts";

export default function (pi: ExtensionAPI) {
  registerEditor(pi);
  registerHeader(pi);
  registerWorkingIndicator(pi);
  pi.registerToolRenderer((toolName, next) => toolRow(toolName, next()));
}
