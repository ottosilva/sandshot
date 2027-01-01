#!/usr/bin/env bash
set -euo pipefail

# Sandshot — Build all Vulkan 1.3 SPIR-V shaders, native Blood binary, and (optionally) Blood WASM core.
# Usage:
#   ./scripts/build.sh                 # Compile shaders + Release native binary (build/sandshot) + WASM if wasm-ld present
#   ./scripts/build.sh --dev           # Faster dev build
#   ./scripts/build.sh --no-wasm       # Skip web/public/sandshot_game.wasm
#   ./scripts/build.sh --shaders-only  # Compile & validate SPIR-V shaders only

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD_DIR="$REPO_DIR/build"
SHADER_OUT="$BUILD_DIR/shaders"

DEV_FLAG=""
BUILD_WASM=1
SHADERS_ONLY=0

for arg in "$@"; do
    case "$arg" in
        --dev)          DEV_FLAG="--dev" ;;
        --no-wasm)      BUILD_WASM=0 ;;
        --shaders-only) SHADERS_ONLY=1 ;;
        -h|--help)
            sed -n '3,8p' "$0"
            exit 0
            ;;
        *)
            echo "Unknown option: $arg" >&2
            exit 1
            ;;
    esac
done

mkdir -p "$SHADER_OUT/sim" "$SHADER_OUT/render"

if ! command -v glslc >/dev/null 2>&1; then
    echo "[Sandshot] Missing 'glslc' (install shaderc)." >&2
    exit 1
fi

echo "[Sandshot] Compiling Vulkan 1.3 GLSL shaders -> SPIR-V..."
shopt -s nullglob
shader_count=0
for src in "$REPO_DIR"/shaders/sim/*.comp "$REPO_DIR"/shaders/render/*.comp "$REPO_DIR"/shaders/render/*.vert "$REPO_DIR"/shaders/render/*.frag; do
    rel="${src#"$REPO_DIR/shaders/"}"
    out="$SHADER_OUT/${rel}.spv"
    mkdir -p "$(dirname "$out")"
    glslc --target-env=vulkan1.3 -O -I "$REPO_DIR/shaders" "$src" -o "$out"
    if command -v spirv-val >/dev/null 2>&1; then
        spirv-val --target-env vulkan1.3 "$out"
    fi
    shader_count=$((shader_count + 1))
done
echo "[Sandshot] Compiled & validated $shader_count SPIR-V shaders."

if [ "$SHADERS_ONLY" -eq 1 ]; then
    exit 0
fi

cd "$REPO_DIR"
echo "[Sandshot] Building native Blood binary -> build/sandshot ..."
if [ -n "$DEV_FLAG" ]; then
    ./scripts/blood.sh build sandshot.main --dev -o "$BUILD_DIR/sandshot"
else
    ./scripts/blood.sh build sandshot.main -o "$BUILD_DIR/sandshot"
fi

if [ "$BUILD_WASM" -eq 1 ]; then
    echo "[Sandshot] Building Blood WebAssembly gameplay core -> web/public/sandshot_game.wasm ..."
    mkdir -p "$REPO_DIR/web/public"
    if ./scripts/blood.sh build sandshot_wasm --target wasm32-unknown-unknown --emit cdylib -o "$REPO_DIR/web/public/sandshot_game.wasm"; then
        ls -lh "$REPO_DIR/web/public/sandshot_game.wasm"
    else
        echo "[Sandshot] Skipping WASM build (wasm-ld not found; pass --no-wasm to silence)." >&2
    fi
fi

ls -lh "$BUILD_DIR/sandshot"
