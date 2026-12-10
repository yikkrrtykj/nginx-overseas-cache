# rc.5 isolated qualification

The qualification branch derives from PR #18 at `d1ca8fd2d24f6a22942324964c4380a661a312ac` (tree `14381902143e25882c34ae9a18b778969c4ddeea`). The workflow never modifies main. It binds the official candidate to merged product `2d04265bae20d3e63e4034e605d77753775caddf` and tree `8404c701300183bbd726510e03d2d91fee2dd9a9`.

The source job downloads the official Actions ZIP and the immutable rc.4 archive, hashes both downloads, and validates both candidate architecture manifests. A05 uses three Ubuntu versions, with fresh and archived rc.3 upgrade cases in both inactive and failed states. The three rc.4 upgrade jobs are separate. They install the archived rc.4 bytes, verify their state, exercise a failed rc.5 install with restoration to rc.4 and repeat with a successful upgrade. They also check the installed Admin HTML and application acknowledgements from the isolated synthetic WSS origin. The package browser screenshot matrix and permanent archive remain separate qualification work.

## Dispatch the official jobs

Run from an authenticated GitHub CLI with repository Actions write permission. Use Bash.

```bash
set -euo pipefail
repo=yikkrrtykj/nginx-overseas-cache
product=2d04265bae20d3e63e4034e605d77753775caddf
tree=8404c701300183bbd726510e03d2d91fee2dd9a9
[[ $(gh api "repos/$repo/git/ref/heads/main" --jq .object.sha) == "$product" ]]
[[ $(gh api "repos/$repo/git/commits/$product" --jq .tree.sha) == "$tree" ]]
gh workflow run deployment-recovery.yml --repo "$repo" --ref main
[[ $(gh api "repos/$repo/git/ref/heads/main" --jq .object.sha) == "$product" ]]
gh workflow run release-preparation.yml --repo "$repo" --ref main -f version=v2.0.0-rc.5 -f tree="$tree"
gh api "repos/$repo/actions/runs?head_sha=$product&event=workflow_dispatch" \
  --jq '.workflow_runs[] | [.id,.name,.head_sha,.status,.conclusion] | @tsv'
```

After the official release preparation run has succeeded, re-run the initial qualification workflow if its source job stopped for the missing candidate. Re-run the entire workflow so that every matrix cell uses the same resolved input artifact. Check its `head_sha` against the pinned harness commit in the release issue before accepting any results.

```bash
gh run list --repo "$repo" --branch qualification/v2.0.0-rc.5 \
  --workflow rc5-isolated-qualification.yml --json databaseId,headSha,status,conclusion
gh run rerun <qualification-run-id> --repo "$repo"
```

The provenance and job receipts belong in the permanent archive along with final package-browser evidence. Owner VMware and site acceptance remain separate.
