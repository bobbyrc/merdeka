#!/usr/bin/env bash
set -euo pipefail

SKYSCRAPER_VERSION="${SKYSCRAPER_VERSION:-3.21.2}"
SKYSCRAPER_XDG="${SKYSCRAPER_XDG:-0}"

FROM_SOURCE=0
for arg in "$@"; do
  case "$arg" in
    --from-source)
      FROM_SOURCE=1
      ;;
    -h|--help)
      cat <<EOF
Usage: $(basename "$0") [--from-source]

Builds or downloads the self-contained Skyscraper sidecar into build/sidecar/<os>-<arch>/.

Environment variables:
  SKYSCRAPER_VERSION  Skyscraper version tag to fetch (default: 3.21.2)
  SKYSCRAPER_XDG      Set to 1 to enable XDG directory layout (default: 0)

Options:
  --from-source       Compile Skyscraper from source on Linux instead of downloading the AppImage
EOF
      exit 0
      ;;
    *)
      echo "Error: unknown argument: $arg" >&2
      exit 1
      ;;
  esac
done

HOST_OS="$(uname -s)"
case "$HOST_OS" in
  Darwin) GOOS="darwin" ;;
  Linux)  GOOS="linux" ;;
  *)
    echo "Error: unsupported OS: $HOST_OS (expected Darwin or Linux)" >&2
    exit 1
    ;;
esac

HOST_ARCH="$(uname -m)"
case "$HOST_ARCH" in
  arm64|aarch64)
    GOARCH="arm64"
    LINUX_ARCH="aarch64"
    ;;
  x86_64|amd64)
    GOARCH="amd64"
    LINUX_ARCH="x86_64"
    ;;
  *)
    echo "Error: unsupported architecture: $HOST_ARCH" >&2
    exit 1
    ;;
esac

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${REPO_ROOT}/build/sidecar/${GOOS}-${GOARCH}"
mkdir -p "$OUT_DIR"

TMP_DIR=""
cleanup() {
  if [ -n "$TMP_DIR" ] && [ -d "$TMP_DIR" ]; then
    rm -rf "$TMP_DIR"
  fi
}
trap cleanup EXIT

find_qt_tool() {
  local tool="$1"
  if command -v "$tool" >/dev/null 2>&1; then
    command -v "$tool"
    return 0
  fi
  local candidate
  for candidate in \
    "/opt/homebrew/opt/qtbase/bin/${tool}" \
    "/usr/local/opt/qtbase/bin/${tool}" \
    "/opt/homebrew/opt/qt/bin/${tool}" \
    "/usr/local/opt/qt/bin/${tool}" \
    "/usr/lib/qt6/bin/${tool}" \
    "/usr/lib64/qt6/bin/${tool}"
  do
    if [ -x "$candidate" ]; then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

prepare_source() {
  TMP_DIR="$(mktemp -d)"
  local tarball="${TMP_DIR}/skyscraper-${SKYSCRAPER_VERSION}.tar.gz"
  local src_url="https://github.com/Gemba/skyscraper/archive/refs/tags/${SKYSCRAPER_VERSION}.tar.gz"

  echo "Downloading Skyscraper ${SKYSCRAPER_VERSION} source from ${src_url}..."
  curl -fsSL "$src_url" -o "$tarball"
  tar -xzf "$tarball" -C "$TMP_DIR"

  local src_dir
  src_dir="$(find "$TMP_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  if [ -z "$src_dir" ] || [ ! -f "${src_dir}/skyscraper.pro" ]; then
    echo "Error: failed to locate skyscraper.pro in extracted archive" >&2
    exit 1
  fi

  cd "$src_dir"
  local patch_file="${REPO_ROOT}/scripts/patches/skyscraper-${SKYSCRAPER_VERSION}-perf.patch"
  if [ -f "$patch_file" ]; then
    echo "Applying performance patch $(basename "$patch_file")..."
    patch -p1 < "$patch_file"
  fi
  if [ "$SKYSCRAPER_XDG" = "1" ]; then
    echo "Enabling XDG directory layout (DEFINES += XDG)..."
    sed -i.bak 's/^#DEFINES += XDG/DEFINES += XDG/' skyscraper.pro
    rm -f skyscraper.pro.bak
    if ! grep -q '^DEFINES += XDG' skyscraper.pro; then
      echo "Error: failed to enable DEFINES += XDG in skyscraper.pro" >&2
      exit 1
    fi
  fi
}

if [ "$GOOS" = "darwin" ]; then
  QMAKE6="$(find_qt_tool qmake6 || true)"
  MACDEPLOYQT="$(find_qt_tool macdeployqt || true)"
  if [ -z "$QMAKE6" ] || [ -z "$MACDEPLOYQT" ]; then
    echo "Error: Qt 6 tools (qmake6, macdeployqt) not found. Install Qt 6 base via Homebrew: brew install qtbase" >&2
    exit 1
  fi

  prepare_source

  echo "Configuring Skyscraper with ${QMAKE6}..."
  BUNDLE_QRC=1 "$QMAKE6" skyscraper.pro
  echo "Building Skyscraper..."
  make -j"$(sysctl -n hw.ncpu)"

  if [ ! -d "Skyscraper.app" ]; then
    echo "Error: expected Skyscraper.app bundle was not produced" >&2
    exit 1
  fi

  echo "Bundling Qt frameworks and plugins with ${MACDEPLOYQT}..."
  "$MACDEPLOYQT" Skyscraper.app -always-overwrite

  rm -rf "${OUT_DIR}/Skyscraper.app"
  cp -R Skyscraper.app "${OUT_DIR}/Skyscraper.app"

  BIN_PATH="${OUT_DIR}/Skyscraper.app/Contents/MacOS/Skyscraper"
  echo "Verifying portable dylib references in ${BIN_PATH}..."
  OTOOL_OUT="$(otool -L "$BIN_PATH")"
  echo "$OTOOL_OUT"
  if echo "$OTOOL_OUT" | grep -qE '(/opt/homebrew|/usr/local)'; then
    echo "Error: non-portable /opt/homebrew or /usr/local dylib reference detected in ${BIN_PATH}" >&2
    exit 1
  fi

  echo "Smoke-testing ${BIN_PATH} --version..."
  "$BIN_PATH" --version
elif [ "$GOOS" = "linux" ]; then
  if [ "$FROM_SOURCE" = "1" ]; then
    QMAKE6="$(find_qt_tool qmake6 || true)"
    if [ -z "$QMAKE6" ]; then
      echo "Error: qmake6 not found. Install Qt 6 development packages (e.g., qt6-base-dev qt6-tools-dev) to build from source." >&2
      exit 1
    fi

    prepare_source

    echo "Configuring Skyscraper with ${QMAKE6}..."
    BUNDLE_QRC=1 "$QMAKE6" skyscraper.pro
    echo "Building Skyscraper..."
    make -j"$(nproc)"

    if [ ! -x "Skyscraper" ]; then
      echo "Error: expected Skyscraper binary was not produced" >&2
      exit 1
    fi

    cp Skyscraper "${OUT_DIR}/Skyscraper"
    chmod +x "${OUT_DIR}/Skyscraper"
    echo "Smoke-testing ${OUT_DIR}/Skyscraper --version..."
    "${OUT_DIR}/Skyscraper" --version
  else
    XDG_SUFFIX=""
    if [ "$SKYSCRAPER_XDG" = "1" ]; then
      XDG_SUFFIX="-XDG"
    fi

    APPIMAGE_URL="https://github.com/Gemba/skyscraper/releases/download/${SKYSCRAPER_VERSION}/Skyscraper-${SKYSCRAPER_VERSION}-${LINUX_ARCH}${XDG_SUFFIX}.AppImage"
    APPIMAGE_DEST="${OUT_DIR}/Skyscraper.AppImage"
    TMP_DIR="$(mktemp -d)"

    echo "Downloading Skyscraper ${SKYSCRAPER_VERSION} AppImage from ${APPIMAGE_URL}..."
    curl -fsSL "$APPIMAGE_URL" -o "${TMP_DIR}/Skyscraper.AppImage"
    chmod +x "${TMP_DIR}/Skyscraper.AppImage"
    mv "${TMP_DIR}/Skyscraper.AppImage" "$APPIMAGE_DEST"

    echo "Smoke-testing ${APPIMAGE_DEST} --version..."
    if ! "$APPIMAGE_DEST" --version; then
      echo "Direct AppImage execution failed (likely missing FUSE); retrying with APPIMAGE_EXTRACT_AND_RUN=1..."
      APPIMAGE_EXTRACT_AND_RUN=1 "$APPIMAGE_DEST" --version
    fi
  fi
fi

echo "Skyscraper sidecar ready in ${OUT_DIR}"
