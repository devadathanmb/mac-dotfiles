#!/usr/bin/env bash
# Run the Pi extension tests against the installed Pi.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec node --import ./scripts/resolve-pi.mjs --test "agent/extensions/**/*.test.ts"
