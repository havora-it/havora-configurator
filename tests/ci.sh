#!/bin/sh
# Bau, Lint, Testvektoren und Browser-Test (Chromium headless) der Seite.
# Läuft im nackten Container debian:trixie (Runner debian-13 bzw.
# tests/run-in-container.sh); fehlende Pakete installiert es aus Debian.
#   sh tests/ci.sh [quelle]
set -eu
src=${1:-$(cd "$(dirname "$0")/.." && pwd)}
need=""
command -v node >/dev/null || need="$need nodejs"
command -v chromium >/dev/null || need="$need chromium fonts-dejavu-core"
command -v shellcheck >/dev/null || need="$need shellcheck"
if [ -n "$need" ]; then
	apt-get update -qq >/dev/null
	# shellcheck disable=SC2086
	DEBIAN_FRONTEND=noninteractive apt-get install -qq -y --no-install-recommends $need >/dev/null
fi
echo "node $(node --version), $(chromium --version 2>/dev/null)"
# Quelle read-only eingebunden: in einer Kopie bauen
work=$(mktemp -d)
cp -a "$src/." "$work/"
cd "$work"
rm -rf build dist
shellcheck tests/*.sh tools/*.sh
node tools/build.js
node tools/lint.js
node tools/stages-test.js
node tools/vectors.js | tee build/vectors.txt | grep -v '^OK' || true
grep -q '^Ergebnis gesamt: \([0-9]*\) von \1 wie erwartet' build/vectors.txt
node --experimental-websocket tools/browser-test.js dist chromium
# Ergebnisse zurück, wenn die Quelle beschreibbar ist (CI: Artefakte)
if [ -w "$src" ]; then
	mkdir -p "$src/out"
	cp -a dist "$src/out/" && cp -a build/shots build/vectors.txt "$src/out/"
fi
echo "Ergebnis CI: OK"
