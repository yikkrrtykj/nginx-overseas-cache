#!/usr/bin/env bash
set -Eeuo pipefail
export GIT_NO_REPLACE_OBJECTS=1
repo=$(cd -- "$(dirname -- "$0")/../.." && git rev-parse --show-toplevel)

read_baseline() {
    local name=$1 key
    read -r key commit tree version < <(awk -v key="$name" '$1==key' "$repo/tests/qualification/baselines.tsv") || exit 2
    [[ $key == "$name" && $commit =~ ^[0-9a-f]{40}$ && $tree =~ ^[0-9a-f]{40}$ ]]
    [[ $(git -C "$repo" rev-parse --verify "$commit^{tree}") == "$tree" ]]
}

if [[ ${1:-} == archive-v1 ]]; then
    read_baseline v1
    exec git -C "$repo" archive "$commit"
fi

scratch=$(mktemp -d)
cleanup() {
    for dir in "$scratch"/*; do
        if [[ -d $dir ]]; then git -C "$repo" worktree remove --force "$dir"; fi
    done
    rmdir "$scratch"
}
trap cleanup EXIT

build() {
    local name=$1 commit tree version
    read_baseline "$name"
    git -C "$repo" worktree add --detach "$scratch/$name" "$commit"
    (
        cd "$scratch/$name"
        [[ $(git rev-parse HEAD) == "$commit" ]]
        bash scripts/build-release.sh "$version"
        cd dist
        sha256sum --check --strict SHA256SUMS
        printf 'commit %s\ntree %s\nversion %s\nbuild bash scripts/build-release.sh %s\ngo %s\nnode %s\nnpm %s\n' \
            "$commit" "$tree" "$version" "$version" "$(go version)" "$(node --version)" "$(npm --version)" > BASELINE.txt
    )
    mkdir -p "$repo/$name-dist"
    for artifact in "$scratch/$name/dist/"*; do cp -- "$artifact" "$repo/$name-dist/"; done
}

name=${1:-both}
if [[ $name == both ]]; then
    build original
    build prior
elif [[ $name =~ ^(original|prior|rc[1-9][0-9]*)$ ]]; then
    build "$name"
else
    exit 2
fi
