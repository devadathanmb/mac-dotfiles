// Lets tests import Pi's packages from the installed Pi, as extensions do at run time.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

const PACKAGE = "@earendil-works/pi-coding-agent";
const install = execFileSync("mise", ["where", `npm:${PACKAGE}`], { encoding: "utf8" }).trim();
// Pi's dependencies resolve only from its real path, not through mise's link.
const parentURL = pathToFileURL(`${realpathSync(`${install}/node_modules/${PACKAGE}`)}/package.json`).href;

registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier, specifier.startsWith("@earendil-works/") ? { ...context, parentURL } : context),
});
