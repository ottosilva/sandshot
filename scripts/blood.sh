#!/usr/bin/env bash
# Isolated Blood v0.0.28 wrapper for Sandshot (never modifies ~/.local/share/blood-apps)
set -euo pipefail

BLOOD_DIR="${SANDSHOT_BLOOD_DIR:-$HOME/.local/share/blood-0.0.28}"
BLOOD_BIN="$BLOOD_DIR/blood"

if [ ! -x "$BLOOD_BIN" ]; then
    echo "error: Blood v0.0.28 not found at $BLOOD_BIN" >&2
    echo "Run ./scripts/install_blood.sh to install isolated Blood v0.0.28." >&2
    exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Strip -fno-gnu-inline-asm if Clang 23+ rejects it (anomalyco/blood#229)
export BLOOD_CC="${BLOOD_CC:-$SCRIPT_DIR/blood_cc.sh}"
export BLOOD_CPU="${BLOOD_CPU:-generic}"
export BLOOD_JOBS="${BLOOD_JOBS:-6}"

# Auto-discover wasm-ld from PATH or rustup for wasm32-unknown-unknown builds
if [ -z "${BLOOD_WASM_LD:-}" ]; then
    if command -v wasm-ld >/dev/null 2>&1; then
        export BLOOD_WASM_LD="$(command -v wasm-ld)"
    else
        WASM_LD_CAND="$(find "$HOME/.rustup/toolchains" -name 'wasm-ld' -type f -executable 2>/dev/null | head -n 1 || true)"
        if [ -n "$WASM_LD_CAND" ]; then
            export BLOOD_WASM_LD="$WASM_LD_CAND"
        fi
    fi
fi

exec "$BLOOD_BIN" "$@"
