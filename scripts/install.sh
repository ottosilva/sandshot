#!/usr/bin/env bash
set -euo pipefail

# Sandshot 2.5D — Quick Build & Desktop App Installer (Linux / Vulkan 1.3)
# Usage:
#   ./scripts/install.sh                  # Build Release + install desktop launcher & ~/.local/bin/sandshot
#   ./scripts/install.sh --install-deps   # Also install missing system packages via pacman/apt/dnf
#   ./scripts/install.sh --skip-verify    # Skip 15-frame Vulkan smoke check
#   ./scripts/install.sh --uninstall      # Remove launcher, icons, and ~/.local/bin/sandshot

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD_DIR="$REPO_DIR/build"
BIN_PATH="$BUILD_DIR/sandshot"

LOCAL_BIN_DIR="$HOME/.local/bin"
APPS_DIR="$HOME/.local/share/applications"
ICONS_BASE="$HOME/.local/share/icons"
DESKTOP_FILE="$APPS_DIR/sandshot.desktop"
DESKTOP_SHORTCUT="$HOME/Desktop/sandshot.desktop"

INSTALL_DEPS=0
SKIP_VERIFY=0
UNINSTALL=0

for arg in "$@"; do
    case "$arg" in
        --install-deps) INSTALL_DEPS=1 ;;
        --skip-verify)  SKIP_VERIFY=1 ;;
        --uninstall)    UNINSTALL=1 ;;
        -h|--help)
            sed -n '3,10p' "$0"
            exit 0
            ;;
        *)
            echo "Unknown option: $arg" >&2
            exit 1
            ;;
    esac
done

if [ "$UNINSTALL" -eq 1 ]; then
    echo "[Sandshot] Removing desktop entries, icons, and launcher..."
    rm -f "$DESKTOP_FILE" "$DESKTOP_SHORTCUT" "$LOCAL_BIN_DIR/sandshot" \
          "$ICONS_BASE/sandshot.svg" "$ICONS_BASE/sandshot.png" \
          "$ICONS_BASE/hicolor/scalable/apps/sandshot.svg" \
          "$ICONS_BASE/hicolor/256x256/apps/sandshot.png"
    command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS_DIR" 2>/dev/null || true
    echo "[Sandshot] Uninstalled cleanly."
    exit 0
fi

install_system_deps() {
    if command -v pacman >/dev/null 2>&1; then
        echo "[Sandshot] Installing Arch/Omarchy dependencies via pacman..."
        sudo pacman -S --needed --noconfirm \
            cmake ninja gcc sdl3 sqlite shaderc spirv-tools \
            vulkan-headers vulkan-icd-loader vulkan-validation-layers vulkan-tools
    elif command -v apt-get >/dev/null 2>&1; then
        echo "[Sandshot] Installing Debian/Ubuntu dependencies via apt..."
        sudo apt-get update
        sudo apt-get install -y \
            build-essential cmake ninja-build git pkg-config \
            libvulkan-dev vulkan-validationlayers vulkan-tools glslc \
            libsdl3-dev libsqlite3-dev librsvg2-bin
    elif command -v dnf >/dev/null 2>&1; then
        echo "[Sandshot] Installing Fedora dependencies via dnf..."
        sudo dnf install -y \
            gcc-c++ cmake ninja-build git \
            vulkan-headers vulkan-loader-devel vulkan-validation-layers vulkan-tools glslc \
            SDL3-devel sqlite-devel librsvg2-tools
    else
        echo "[Sandshot] Unsupported package manager. Please install: C++20 compiler, cmake, ninja, glslc, Vulkan 1.3 headers/loader, SDL3, SQLite3." >&2
        exit 1
    fi
}

if [ "$INSTALL_DEPS" -eq 1 ]; then
    install_system_deps
fi

# Preflight dependency checks with actionable instructions
missing=()
for cmd in cmake ninja glslc; do
    command -v "$cmd" >/dev/null 2>&1 || missing+=("$cmd")
done
if ! command -v g++ >/dev/null 2>&1 && ! command -v clang++ >/dev/null 2>&1; then
    missing+=("c++-compiler")
fi
if [ ! -f /usr/include/vulkan/vulkan.h ] && [ ! -f /usr/local/include/vulkan/vulkan.h ]; then
    missing+=("vulkan-headers")
fi
if ! pkg-config --exists sdl3 2>/dev/null && [ ! -f /usr/lib/cmake/SDL3/SDL3Config.cmake ] && [ ! -f /usr/lib64/cmake/SDL3/SDL3Config.cmake ]; then
    missing+=("sdl3")
fi
if [ ! -f /usr/include/sqlite3.h ] && [ ! -f /usr/local/include/sqlite3.h ]; then
    missing+=("sqlite3")
fi

if [ "${#missing[@]}" -gt 0 ]; then
    echo "[Sandshot] Missing build dependencies: ${missing[*]}" >&2
    echo "Run again with: ./scripts/install.sh --install-deps" >&2
    exit 1
fi

echo "[Sandshot] Configuring & building Release binary (C++20 + Vulkan 1.3)..."
cmake -S "$REPO_DIR" -B "$BUILD_DIR" -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build "$BUILD_DIR"

if [ "$SKIP_VERIFY" -eq 0 ] && { [ -n "${WAYLAND_DISPLAY:-}" ] || [ -n "${DISPLAY:-}" ]; }; then
    echo "[Sandshot] Running 15-frame Vulkan smoke check..."
    "$BIN_PATH" --no-validate --smoke-frames 15 >/dev/null
fi

# Install icon (SVG + rendered 256x256 PNG when available)
mkdir -p "$APPS_DIR" "$LOCAL_BIN_DIR" \
         "$ICONS_BASE/hicolor/scalable/apps" \
         "$ICONS_BASE/hicolor/256x256/apps"

ICON_TARGET="$ICONS_BASE/sandshot.svg"
if [ -f "$REPO_DIR/assets/sandshot.svg" ]; then
    cp "$REPO_DIR/assets/sandshot.svg" "$ICONS_BASE/sandshot.svg"
    cp "$REPO_DIR/assets/sandshot.svg" "$ICONS_BASE/hicolor/scalable/apps/sandshot.svg"
    if command -v rsvg-convert >/dev/null 2>&1; then
        rsvg-convert -w 256 -h 256 "$REPO_DIR/assets/sandshot.svg" -o "$ICONS_BASE/sandshot.png"
        cp "$ICONS_BASE/sandshot.png" "$ICONS_BASE/hicolor/256x256/apps/sandshot.png"
        ICON_TARGET="$ICONS_BASE/sandshot.png"
    elif command -v magick >/dev/null 2>&1; then
        magick -background none -resize 256x256 "$REPO_DIR/assets/sandshot.svg" "$ICONS_BASE/sandshot.png"
        cp "$ICONS_BASE/sandshot.png" "$ICONS_BASE/hicolor/256x256/apps/sandshot.png"
        ICON_TARGET="$ICONS_BASE/sandshot.png"
    fi
fi

# Install CLI launcher wrapper in ~/.local/bin/sandshot
cat > "$LOCAL_BIN_DIR/sandshot" <<EOF
#!/usr/bin/env bash
cd "$REPO_DIR"
exec "$BIN_PATH" "\$@"
EOF
chmod +x "$LOCAL_BIN_DIR/sandshot"

# Install XDG .desktop entry (App Launcher + optional ~/Desktop shortcut)
cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=Sandshot
GenericName=2.5D Skillshot & Pixel-Sand Arena
Comment=Arena 2.5D Pixel-Voxel de kiting y skillshots en C++20 + Vulkan 1.3
Exec=$LOCAL_BIN_DIR/sandshot
Path=$REPO_DIR
Icon=$ICON_TARGET
Terminal=false
Categories=Game;ActionGame;
Keywords=game;sandshot;skillshot;vulkan;sand;lol;dodge;
StartupNotify=true
StartupWMClass=sandshot
EOF
chmod +x "$DESKTOP_FILE"

if [ -d "$HOME/Desktop" ]; then
    cp "$DESKTOP_FILE" "$DESKTOP_SHORTCUT"
    chmod +x "$DESKTOP_SHORTCUT"
    command -v gio >/dev/null 2>&1 && gio set "$DESKTOP_SHORTCUT" metadata::trusted true 2>/dev/null || true
    echo "[Sandshot] Desktop shortcut installed: $DESKTOP_SHORTCUT"
fi

command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS_DIR" 2>/dev/null || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -f -t "$ICONS_BASE/hicolor" 2>/dev/null || true

echo ""
echo "[Sandshot] Installation complete!"
echo "  App Launcher: $DESKTOP_FILE"
echo "  CLI Command:  $LOCAL_BIN_DIR/sandshot (or $BIN_PATH)"
echo "  Icon:         $ICON_TARGET"
echo "  Launch now:   sandshot   (or search 'Sandshot' in your app launcher)"
