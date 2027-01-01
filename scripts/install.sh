#!/usr/bin/env bash
set -euo pipefail

# Sandshot — Quick Build & Desktop App Installer (100% Blood v0.0.28 + Vulkan 1.3)
# Usage:
#   ./scripts/install.sh                  # Build Release + install desktop launcher & ~/.local/bin/sandshot
#   ./scripts/install.sh --install-deps   # Also install missing system packages via pacman/apt/dnf + isolated Blood v0.0.28
#   ./scripts/install.sh --skip-verify    # Skip 15-frame Vulkan smoke check
#   ./scripts/install.sh --uninstall      # Remove launcher, icons, and ~/.local/bin/sandshot

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD_DIR="$REPO_DIR/build"
BIN_PATH="$BUILD_DIR/sandshot"
BLOOD_VER="0.0.28"
BLOOD_DIR="${BLOOD_SANDSHOT_HOME:-$HOME/.local/share/blood-$BLOOD_VER}"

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
    echo "[Sandshot] Removing desktop entries, icons, and launchers..."
    rm -f "$DESKTOP_FILE" "$DESKTOP_SHORTCUT" \
          "$LOCAL_BIN_DIR/sandshot" "$LOCAL_BIN_DIR/blood-sandshot" \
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
            clang sdl3 freetype2 shaderc spirv-tools curl \
            vulkan-headers vulkan-icd-loader vulkan-validation-layers vulkan-tools
    elif command -v apt-get >/dev/null 2>&1; then
        echo "[Sandshot] Installing Debian/Ubuntu dependencies via apt..."
        sudo apt-get update
        sudo apt-get install -y \
            clang curl pkg-config \
            libvulkan-dev vulkan-validationlayers vulkan-tools glslc \
            libsdl3-dev libfreetype-dev librsvg2-bin
    elif command -v dnf >/dev/null 2>&1; then
        echo "[Sandshot] Installing Fedora dependencies via dnf..."
        sudo dnf install -y \
            clang curl pkgconf-pkg-config \
            vulkan-headers vulkan-loader-devel vulkan-validation-layers vulkan-tools glslc \
            SDL3-devel freetype-devel librsvg2-tools
    else
        echo "[Sandshot] Unsupported package manager. Install: clang (16+), glslc, Vulkan 1.3 headers/loader, SDL3, FreeType2, curl." >&2
        exit 1
    fi
}

install_isolated_blood() {
    if [ -x "$BLOOD_DIR/blood" ] && [ -s "$BLOOD_DIR/std-store/sysroot.k2" ]; then
        return 0
    fi
    echo "[Sandshot] Installing isolated Blood v$BLOOD_VER -> $BLOOD_DIR ..."
    local arch host archive base tmp
    arch="$(uname -m)"
    case "$arch" in
        x86_64)  host="linux-x86_64" ;;
        aarch64) host="linux-arm64" ;;
        *) echo "Unsupported CPU architecture: $arch" >&2; exit 1 ;;
    esac
    archive="blood-$BLOOD_VER-$host.tar.gz"
    base="https://github.com/anomalyco/blood/releases/download/v$BLOOD_VER"
    mkdir -p "$(dirname "$BLOOD_DIR")"
    tmp="$(mktemp -d "${BLOOD_DIR}.tmp.XXXXXX")"
    trap 'rm -rf "$tmp"' RETURN
    curl -fsSL "$base/$archive" -o "$tmp/$archive"
    curl -fsSL "$base/SHA256SUMS.txt" -o "$tmp/SHA256SUMS.txt"
    (
        cd "$tmp"
        grep "  $archive\$" SHA256SUMS.txt > archive.sha256
        sha256sum -c archive.sha256
    )
    mkdir -m 0755 "$tmp/install"
    tar -xzf "$tmp/$archive" -C "$tmp/install"
    mv "$tmp/install" "$BLOOD_DIR"
    "$BLOOD_DIR/blood" --version
}

if [ "$INSTALL_DEPS" -eq 1 ]; then
    install_system_deps
    install_isolated_blood
fi

# Preflight dependency checks
missing=()
for cmd in clang glslc; do
    command -v "$cmd" >/dev/null 2>&1 || missing+=("$cmd")
done
if [ ! -x "$BLOOD_DIR/blood" ] && [ ! -x "${BLOOD_BIN:-}" ]; then
    missing+=("blood-v$BLOOD_VER")
fi
if [ ! -f /usr/include/vulkan/vulkan.h ] && [ ! -f /usr/local/include/vulkan/vulkan.h ]; then
    missing+=("vulkan-headers")
fi
if ! pkg-config --exists sdl3 2>/dev/null && [ ! -f /usr/include/SDL3/SDL.h ]; then
    missing+=("sdl3")
fi
if ! pkg-config --exists freetype2 2>/dev/null && [ ! -d /usr/include/freetype2 ]; then
    missing+=("freetype2")
fi

if [ "${#missing[@]}" -gt 0 ]; then
    echo "[Sandshot] Missing build dependencies: ${missing[*]}" >&2
    echo "Run again with: ./scripts/install.sh --install-deps" >&2
    exit 1
fi

echo "[Sandshot] Building Release binary (Blood v$BLOOD_VER + Vulkan 1.3)..."
"$REPO_DIR/scripts/build.sh" --no-wasm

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

# Install single canonical CLI launcher (~/.local/bin/sandshot) and clean any old blood-sandshot alias
cat > "$LOCAL_BIN_DIR/sandshot" <<EOF
#!/usr/bin/env bash
cd "$REPO_DIR"
exec "$BIN_PATH" "\$@"
EOF
chmod +x "$LOCAL_BIN_DIR/sandshot"
rm -f "$LOCAL_BIN_DIR/blood-sandshot"

# Install single official XDG .desktop entry (Sandshot, powered by Blood + Vulkan 1.3)
cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=Sandshot
GenericName=2.5D Skillshot & Pixel-Sand Arena
Comment=Arena 2.5D Pixel-Voxel de kiting y skillshots (Blood + Vulkan 1.3)
Exec=$LOCAL_BIN_DIR/sandshot
Path=$REPO_DIR
Icon=$ICON_TARGET
Terminal=false
Categories=Game;ActionGame;
Keywords=game;sandshot;blood;skillshot;vulkan;sand;lol;dodge;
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
echo "  App Launcher: $DESKTOP_FILE (Name=Sandshot)"
echo "  CLI Command:  $LOCAL_BIN_DIR/sandshot"
echo "  Icon:         $ICON_TARGET"
echo "  Launch now:   sandshot   (or search 'Sandshot' in your app launcher)"
