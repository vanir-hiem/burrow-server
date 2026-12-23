#!/usr/bin/env bash
# Builds the Windows installer for the version in package.json, on Linux (GitHub Actions).
#   tools/release/build-installer.sh [out-dir]      -> <out-dir>/Burrow-Server-Setup-<version>.exe (default: dist/)
# Needs: node/npm, curl, makensis (apt-get install -y nsis). Bundles Node itself, checked against nodejs.org's
# SHASUMS256.txt, so nobody has to install it. Dependencies come from package-lock.json.
set -euo pipefail
NODE=v24.24.0
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="$(mkdir -p "${1:-$ROOT/dist}" && cd "${1:-$ROOT/dist}" && pwd)"
V=$(node -p "require('$ROOT/package.json').version")
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
APP="$WORK/dist/win-unpacked"; mkdir -p "$APP/app"
echo "Burrow Server $V on Node $NODE"

curl -fsSL -o "$APP/Burrow Server.exe" "https://nodejs.org/dist/$NODE/win-x64/node.exe"
WANT=$(curl -fsSL "https://nodejs.org/dist/$NODE/SHASUMS256.txt" | awk '$2=="win-x64/node.exe"{print $1}')
GOT=$(sha256sum "$APP/Burrow Server.exe" | cut -d' ' -f1)
[ -n "$WANT" ] && [ "$WANT" = "$GOT" ] || { echo "Node checksum mismatch ($GOT vs $WANT)"; exit 1; }
curl -fsSL -o "$APP/NODE-LICENSE.txt" "https://raw.githubusercontent.com/nodejs/node/$NODE/LICENSE"

cp -r "$ROOT/bin" "$ROOT/src" "$ROOT/LICENSE" "$ROOT/package.json" "$ROOT/package-lock.json" "$APP/app/"
( cd "$APP/app" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund >/dev/null )
printf '@"%%~dp0Burrow Server.exe" "%%~dp0app\\bin\\burrow-server.js" %%*\r\n' > "$APP/burrow-server.cmd"

cp "$ROOT/installer/installer.nsi" "$ROOT/installer/icon.ico" "$WORK/"
sed -i "s/^!define VERSION \".*\"/!define VERSION \"$V\"/" "$WORK/installer.nsi"
( cd "$WORK" && makensis -V2 -WX installer.nsi )
cp "$WORK/dist/Burrow-Server-Setup-$V.exe" "$OUT/"
sha256sum "$OUT/Burrow-Server-Setup-$V.exe"
