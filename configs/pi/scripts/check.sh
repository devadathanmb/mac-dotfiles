#!/usr/bin/env bash
# Type-check and test the Pi extensions against the installed Pi.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
install="$(mise where npm:@earendil-works/pi-coding-agent)"
package="$(realpath "$install/node_modules/@earendil-works/pi-coding-agent")"
# Link what the extensions import, so that Node, TypeScript and editors all find it.
mkdir -p node_modules
ln -sfn "$(dirname "$package")" node_modules/@earendil-works
ln -sfn "$install/node_modules/.mise/node_modules/@types" node_modules/@types
ln -sfn "$install/node_modules/.mise/node_modules/typebox" node_modules/typebox

tsc --project tsconfig.json
node --test "agent/extensions/**/*.test.ts"
