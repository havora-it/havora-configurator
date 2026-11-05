#!/bin/sh
# Neues Release-Asset von freehold-schema übernehmen: laden, gegen die
# veröffentlichte Prüfsumme (.sha256) prüfen, nach vendor/schema/ legen und
# bundles.json anpassen. Danach bauen, Testvektoren laufen lassen, committen.
#   tools/schema-update.sh <version> [token]
# Token (bzw. FORGEJO_TOKEN): nur nötig, solange freehold-schema privat ist.
set -eu
version=${1:?Version von havora-schema, z. B. 0.1.3}
token=${2:-${FORGEJO_TOKEN:-}}
root=$(cd "$(dirname "$0")/.." && pwd)
url=$(sed -n 's/^ *"url": "\(.*\)",*$/\1/p' "$root/bundles.json" | sed "s/{version}/$version/g")
name="havora-schema-$version.tar.gz"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
get() {
	if [ -n "$token" ]; then
		curl -sSfL -H "Authorization: token $token" -o "$2" "$1"
	else
		curl -sSfL -o "$2" "$1"
	fi
}
get "$url" "$tmp/$name"
get "$url.sha256" "$tmp/$name.sha256"
(cd "$tmp" && sha256sum -c "$name.sha256")
sum=$(cut -d' ' -f1 "$tmp/$name.sha256")
old=$(sed -n 's/^ *"version": "\(.*\)",$/\1/p' "$root/bundles.json" | head -n1)
cp "$tmp/$name" "$root/vendor/schema/$name"
[ "$old" = "$version" ] || rm -f "$root/vendor/schema/havora-schema-$old.tar.gz"
sed -i -e "s/\"version\": \"$old\"/\"version\": \"$version\"/" \
	-e "s/\"sha256\": \"[0-9a-f]*\"/\"sha256\": \"$sum\"/" "$root/bundles.json"
echo "havora-schema $old -> $version ($sum); jetzt: node tools/build.js && node tools/vectors.js"
