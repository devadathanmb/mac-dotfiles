# Homebrew's vendor_conf.d runs before config.fish. Activate mise only
# once, after custom/env.fish sets PATH and we enable aggressive mode.
set -g MISE_FISH_AUTO_ACTIVATE 0
