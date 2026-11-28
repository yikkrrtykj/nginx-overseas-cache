#!/usr/bin/env bash
set -Eeuo pipefail
repo=$(git rev-parse --show-toplevel)
scratch=$(mktemp -d)

read -r v1 v1tree <<<'0e2bb77bdacc4e1f825858a0d59e2070828dd1b7 089ed68213a1ce96e18d7dacbe4624a278395326'
read -r original original_tree <<<'8eaeb2aa8d8b6552fc5abe7aaf04581678814a88 23e87b4542caf050dfd2fe4dc64049485983bf89'
read -r prior prior_tree <<<'63a39bfe5a920553633defc834f91af422f0d0dd eaf78949174a37df34cce13d5e5f9bb497b5ab8c'
cleanup() {
    for name in original prior; do git -C "$repo" worktree remove --force "$scratch/$name" 2>/dev/null || true; done
    rmdir "$scratch" 2>/dev/null || true
}
trap cleanup EXIT
[[ $(git rev-parse "$v1^{tree}") == "$v1tree" ]]

build() {
    local name=$1 commit=$2 tree=$3
    [[ $(git rev-parse "$commit^{tree}") == "$tree" ]]
    git worktree add --detach "$scratch/$name" "$commit"
    (
        cd "$scratch/$name"
        [[ $(git rev-parse HEAD) == "$commit" ]]
        bash scripts/build-release.sh
        cd dist
        sha256sum --check --strict SHA256SUMS
        printf 'commit %s\ntree %s\ngo %s\nnode %s\n' "$commit" "$tree" "$(go version)" "$(node --version)" > BASELINE.txt
    )
    mkdir -p "$repo/$name-dist"
    cp "$scratch/$name/dist/"* "$repo/$name-dist/"
}

case "${1:-both}" in
    original) build original "$original" "$original_tree" ;;
    prior) build prior "$prior" "$prior_tree" ;;
    both) build original "$original" "$original_tree"; build prior "$prior" "$prior_tree" ;;
    *) exit 2 ;;
esac
