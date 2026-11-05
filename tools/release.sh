#!/bin/sh
# Release-Asset havora-configurator-<version>.tar.gz (dist/) mit Prüfsumme;
# legt das Release v<version> samt Tag im Forgejo-Repo an, wenn es fehlt
# (der Tag ist die Quelle für das Image in freehold-images, build_git).
# Umgebung: TOKEN (Schreibrecht), GITHUB_SERVER_URL, GITHUB_REPOSITORY,
# GITHUB_SHA (aus Forgejo Actions). Vorher: node tools/build.js
set -eu
src=$(cd "$(dirname "$0")/.." && pwd)
version=$(cat "$src/VERSION")
tag="v$version"
api="${GITHUB_SERVER_URL:?}/api/v1/repos/${GITHUB_REPOSITORY:?}"
auth="Authorization: token ${TOKEN:?}"

code=$(curl -sS -o /dev/null -w '%{http_code}' -H "$auth" "$api/releases/tags/$tag")
if [ "$code" = 200 ]; then
	echo "Release $tag gibt es schon, nichts zu tun"
	exit 0
fi
[ "$code" = 404 ] || { echo "::error::Abfrage Release $tag: HTTP $code"; exit 1; }
[ -f "$src/dist/index.html" ] || { echo "::error::dist/ fehlt (node tools/build.js)"; exit 1; }

out=$(mktemp -d)
name="havora-configurator-$version"
tar -C "$src" --owner=0 --group=0 --sort=name --mtime='@0' \
	--transform "s,^dist,$name," -czf "$out/$name.tar.gz" dist
(cd "$out" && sha256sum "$name.tar.gz" >"$name.tar.gz.sha256")
schema=$(sed -n 's/^ *"version": "\(.*\)",$/\1/p' "$src/bundles.json" | head -n1)
body=$(printf 'Havora Configurator %s (ADR 0031): statische Seite, Schema-Bündel aus havora-schema %s.\n\nPrüfen: sha256sum -c %s.tar.gz.sha256, im Archiv zusätzlich SHA256SUMS. Betrieb: README.\n' \
	"$version" "$schema" "$name")
id=$(jq -n --arg tag "$tag" --arg sha "${GITHUB_SHA:?}" --arg name "Havora Configurator $version" --arg body "$body" \
	'{tag_name: $tag, target_commitish: $sha, name: $name, body: $body}' |
	curl -sSf -H "$auth" -H 'Content-Type: application/json' -X POST --data @- "$api/releases" | jq -r .id)
for f in "$name.tar.gz" "$name.tar.gz.sha256"; do
	curl -sSf -o /dev/null -H "$auth" -F "attachment=@$out/$f" "$api/releases/$id/assets?name=$f"
done
echo "Release $tag mit $name.tar.gz angelegt"
cat "$out/$name.tar.gz.sha256"
