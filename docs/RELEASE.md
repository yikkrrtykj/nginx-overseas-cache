# V2.0.0 release preparation

## Changes since the PR #8 site candidate

- Adds the Linux `overseas-ops` binary with deployment Preflight and Doctor.
- Adds authenticated console diagnostics for installed and running state, cache
  capacity, pending transactions and Recovery Gate.
- Keeps the existing data plane, Admin settings, passwords, cache location and
  recovery procedure. Improves installer phase and version reporting.
- Adds reproducible, validated amd64 and arm64 packages, CycloneDX SBOM, exact
  source manifest, and reusable isolated lifecycle and Renderer evidence.

Use [deployment instructions](DEPLOYMENT.md), [operations and troubleshooting](OPERATIONS.md)
and the [site acceptance checklist](PREPRODUCTION-SITE-CHECKLIST.md).

## Prepare assets

The Linux release preparation workflow builds and validates a pair of artifacts
on a pull request with the label `v2.0.0-rc.1`. After the workflow lands on the
default branch, invoke it with the exact source ref, expected full Tree SHA, and
`v2.0.0-rc.N` or `v2.0.0`. The workflow has read-only GitHub contents permissions
and publishes run Artifacts.

```bash
sha=$(git rev-parse HEAD)
tree=$(git rev-parse 'HEAD^{tree}')
gh workflow run release-preparation.yml --ref <approved-ref> -f version=v2.0.0 -f tree="$tree"
git log -1 --format='%H %T' "$sha"
```

Run local preparation from a trusted Git checkout, with trusted Git metadata,
verified module locks and the documented toolchain.

Before promotion, record the Actions run, artifact ID and digest, pair of tarball
SHA256 values, version, commit and tree. Each archive contains `build.json`,
`sbom.cdx.json`, licenses, installer, binaries, and runbooks. Verify both candidate
hashes with `sha256sum --check --strict SHA256SUMS` on the extracted Actions
Artifact. The native jobs run the binaries and verify their build version.
The publishing authorization and the site change authorization are separate.

## Rebuilding historical fixtures

`tests/qualification/build-baselines.sh` verifies full commit and tree IDs for
V1, the original V2 from PR #3, and the intermediate V2 release from PR #8.
Use full Git history and the current CI-pinned toolchains, Go 1.27.4 and Node 24.
It invokes the original V2 packages' own build scripts from detached worktrees,
and the V1 lifecycle fixture uses `git archive` at the verified V1 revision.
The run builds a fresh Artifacts set and checks package hashes in the same run.
Historical evidence from the original Actions artifacts still identifies the
original binary bytes. The reconstituted regression packages are bound to the
same exact source revisions. An expired Actions Artifact is not needed to run
the suite.
