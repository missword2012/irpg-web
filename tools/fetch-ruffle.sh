#!/usr/bin/env bash
# 下载固定版本的 Ruffle 自托管包到 web/site/ruffle/（不进 git）
set -euo pipefail
TAG="nightly-2026-12-08"
ZIP="ruffle-nightly-2026_12_08-web-selfhosted.zip"
SHA256="3577758ecf2923b8faed6e061b53c95e1eb1815ac0bd104c0b69f5851cae37cb"

HERE="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$HERE/site/ruffle"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

curl -fsSL -o "$TMP/$ZIP" "https://github.com/ruffle-rs/ruffle/releases/download/$TAG/$ZIP"
echo "$SHA256  $TMP/$ZIP" | shasum -a 256 -c -
rm -rf "$DEST"; mkdir -p "$DEST"
unzip -q "$TMP/$ZIP" -d "$DEST"
rm -f "$DEST"/*.map
echo "Ruffle $TAG -> $DEST"
