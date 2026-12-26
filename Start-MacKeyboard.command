#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

# Locate node even when launched from macOS Finder (where shell profiles aren't sourced)
NODE_BIN="$(command -v node 2>/dev/null || true)"

if [ -z "$NODE_BIN" ] && [ -d "$HOME/.nvm/versions/node" ]; then
  NODE_BIN="$(ls -1d "$HOME/.nvm/versions/node"/*/bin/node 2>/dev/null | sort -V | tail -n 1 || true)"
fi

if [ -z "$NODE_BIN" ] && [ -x "/opt/homebrew/bin/node" ]; then
  NODE_BIN="/opt/homebrew/bin/node"
elif [ -z "$NODE_BIN" ] && [ -x "/usr/local/bin/node" ]; then
  NODE_BIN="/usr/local/bin/node"
fi

if [ -z "$NODE_BIN" ]; then
  echo "Error: Node.js (>= 18) was not found. Install it from https://nodejs.org/ or via Homebrew."
  read -r -p "Press Enter to exit..."
  exit 1
fi

exec "$NODE_BIN" ./bin/mac-to-win-keyboard.mjs --open "$@"
