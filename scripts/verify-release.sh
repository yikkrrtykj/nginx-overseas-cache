#!/usr/bin/env bash
set -Eeuo pipefail
release="${1:?supply package version}"
[[ $release =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ ]]
arch=$(dpkg --print-architecture)
[[ $arch == amd64 || $arch == arm64 ]]
commit=$(git rev-parse HEAD)
tree=$(git rev-parse 'HEAD^{tree}')
name=nginx-overseas-cache-$release-linux-$arch
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
(cd dist; sha256sum --check --strict SHA256SUMS)
python3 scripts/verify-package.py "dist/$name.tar.gz" "$name"
tar --extract --gzip --file "dist/$name.tar.gz" --directory "$tmp" --no-same-owner --no-same-permissions
p=$tmp/$name
jq -e --arg v "$release" --arg c "$commit" --arg t "$tree" --arg a "$arch" \
    '.version==$v and .commit==$c and .tree==$t and .architecture==$a and .os=="linux"' "$p/build.json"
jq -e --arg c "$commit" --arg t "$tree" \
    '.bomFormat=="CycloneDX" and (.components|length>0) and
    (.metadata.component.properties | any(.name=="git:commit" and .value==$c)) and
    (.metadata.component.properties | any(.name=="git:tree" and .value==$t))' "$p/sbom.cdx.json"
for command in overseas-admin ws-fanout config-helper overseas-ops; do
    [[ $("$p/bin/$command" --version 2>&1) == "$release" ]]
done
for license in gorilla-websocket x-net x-net-patents x-text x-text-patents go-runtime; do
    [[ -s $p/licenses/$license.txt ]]
done
printf 'Native %s verified against %s (%s)\n' "$arch" "$commit" "$tree"
