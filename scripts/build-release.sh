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
    cp --parents -- \
        nginx/conf.d/proxy-cache.conf \
        nginx/settings.conf.example \
        nginx/sites-available/overseas-cache \
        systemd/v2/nginx-startup.conf \
        systemd/v2/overseas-cache-admin.service \
        systemd/v2/overseas-cache-config.service \
        systemd/v2/overseas-cache-config.socket \
        systemd/v2/overseas-cache-diagnostics.service \
        systemd/v2/overseas-cache-nginx-check.service \
        systemd/v2/overseas-cache-recovery.service \
        systemd/v2/recovery.conf \
        systemd/v2/ws-fanout.service \
        scripts/install-admin.sh \
        scripts/prepare-nginx.sh \
        scripts/install-ws-fanout.sh \
        scripts/change-upstreams.sh \
        README.md \
        "$root/"
    cp "$stage/sbom.cdx.json" "$root/"
    printf '{"version":"%s","commit":"%s","tree":"%s","os":"linux","architecture":"%s"}\n' \
        "$version" "$commit" "$tree" "$arch" > "$root/build.json"
    cp -- docs/DEPLOYMENT.md docs/SECURITY.md docs/OPERATIONS.md docs/RELEASE.md \
        docs/PREPRODUCTION-SITE-CHECKLIST.md docs/RENDERER-ACCEPTANCE.md "$root/"
    install -d "$root/docs/screenshots"
    cp -- docs/screenshots/rc3-{desktop,mobile}.png "$root/docs/screenshots/"
    cp "$(go list -m -f '{{.Dir}}' github.com/gorilla/websocket)/LICENSE" "$root/licenses/gorilla-websocket.txt"
    cp "$(go list -m -f '{{.Dir}}' golang.org/x/net)/LICENSE" "$root/licenses/x-net.txt"
    cp "$(go list -m -f '{{.Dir}}' golang.org/x/net)/PATENTS" "$root/licenses/x-net-patents.txt"
    cp "$(go list -m -f '{{.Dir}}' golang.org/x/text)/LICENSE" "$root/licenses/x-text.txt"
    cp "$(go list -m -f '{{.Dir}}' golang.org/x/text)/PATENTS" "$root/licenses/x-text-patents.txt"
    cp "$(go env GOROOT)/LICENSE" "$root/licenses/go-runtime.txt"
    tar --sort=name --mtime="@$SOURCE_DATE_EPOCH" --owner=0 --group=0 --numeric-owner -C "$stage" -cf - "$name" |
        gzip -n > "$out/$name.tar.gz"
    python3 scripts/verify-package.py "$out/$name.tar.gz" "$name"
done
(cd "$out"; sha256sum "nginx-overseas-cache-$version-linux-amd64.tar.gz" \
    "nginx-overseas-cache-$version-linux-arm64.tar.gz" > SHA256SUMS)
