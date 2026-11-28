#!/usr/bin/env bash
set -Eeuo pipefail

repo=$(cd -- "$(dirname -- "$0")/.." && pwd)
cd "$repo"
version=${1:-$(git rev-parse --short=12 HEAD)}
[[ $version =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ ]] || exit 2
export SOURCE_DATE_EPOCH=$(git show -s --format=%ct HEAD)
export GOTOOLCHAIN=local GOWORK=off GOENV=off GIT_NO_REPLACE_OBJECTS=1
unset GOFLAGS NODE_OPTIONS
commit=$(git rev-parse HEAD)
tree=$(git rev-parse 'HEAD^{tree}')
out=$repo/dist
mkdir -p "$out"
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
mkdir "$stage/source"
git archive "$commit" | tar -xf - -C "$stage/source"
cd "$stage/source"
npm --prefix web ci --ignore-scripts
npm --prefix web run build

python3 scripts/release-metadata.py "$commit" "$tree" "$version" "$stage"
for arch in amd64 arm64; do
    name=nginx-overseas-cache-$version-linux-$arch
    root=$stage/$name
    mkdir -p "$root"/{bin,scripts,licenses}
    for command in overseas-admin ws-fanout config-helper overseas-ops; do
        GOOS=linux GOARCH=$arch CGO_ENABLED=0 go build -mod=readonly -trimpath -buildvcs=false \
            -ldflags="-s -w -buildid= -X main.version=$version" -o "$root/bin/$command" "./cmd/$command"
    done
    cp -r nginx systemd "$root/"
    cp scripts/install-admin.sh scripts/install-ws-fanout.sh scripts/change-upstreams.sh "$root/scripts/"
    cp "$stage/sbom.cdx.json" "$root/"
    printf '{"version":"%s","commit":"%s","tree":"%s","os":"linux","architecture":"%s"}\n' \
        "$version" "$commit" "$tree" "$arch" > "$root/build.json"
    cp README.md "$root/"
    cp docs/DEPLOYMENT.md docs/SECURITY.md docs/OPERATIONS.md docs/RELEASE.md "$root/"
    cp "$(go list -m -f '{{.Dir}}' github.com/gorilla/websocket)/LICENSE" "$root/licenses/gorilla-websocket.txt"
    cp "$(go list -m -f '{{.Dir}}' golang.org/x/net)/LICENSE" "$root/licenses/x-net.txt"
    cp "$(go list -m -f '{{.Dir}}' golang.org/x/net)/PATENTS" "$root/licenses/x-net-patents.txt"
    cp "$(go list -m -f '{{.Dir}}' golang.org/x/text)/LICENSE" "$root/licenses/x-text.txt"
    cp "$(go list -m -f '{{.Dir}}' golang.org/x/text)/PATENTS" "$root/licenses/x-text-patents.txt"
    cp "$(go env GOROOT)/LICENSE" "$root/licenses/go-runtime.txt"
    tar --sort=name --mtime="@$SOURCE_DATE_EPOCH" --owner=0 --group=0 --numeric-owner -C "$stage" -cf - "$name" |
        gzip -n > "$out/$name.tar.gz"
done
(cd "$out"; sha256sum "nginx-overseas-cache-$version-linux-amd64.tar.gz" \
    "nginx-overseas-cache-$version-linux-arm64.tar.gz" > SHA256SUMS)
