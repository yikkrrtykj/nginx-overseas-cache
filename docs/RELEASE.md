# V2.0.0 release preparation

## rc.7 candidate

rc.7 builds on `rc.6` with PR #28 (overview traffic refresh after background polling, tighter non-overview outage detection, same-bucket traffic clock correction, shared `internal/ops/filecache`, and qualification script cleanup) and PR #29 (`filecache.Cache.Store` 50 ms / future-`mtime` guard, `qualityTracker` backward clock jump recovery, non-overview transport outage escalation, failed initial discovery keeping manual save enabled, missing-vs-stale core service tone, management policy/reason label alignment, disk `Health`/`Management` stripping, `preserveMismatch` `State = Fail`, logrotate `maxsize 20M`, `prepare-nginx.sh` binary guard, and doc sync). The exact candidate comes from product commit `7e48c29f6dd6b5845ca0f4a8e8e7f1bd7e7ad898`, Tree `6837f09fa9dcd7b06a70a979ce0b3d310e6bde5e`. The archive commit is `544ea8ce8ac762fc1f4942a8ee499996fdd664ed`, built from official Artifact `18044178907` (run `52284377384`).

- [Permanent candidate ZIP](https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/544ea8ce8ac762fc1f4942a8ee499996fdd664ed/archives/v2.0.0-rc.7/release.zip)
- [Archive, SHA256 and evidence index](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/544ea8ce8ac762fc1f4942a8ee499996fdd664ed/archives/v2.0.0-rc.7/ARCHIVE.md)
- [CI evidence (29/29 PASS)](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/544ea8ce8ac762fc1f4942a8ee499996fdd664ed/archives/v2.0.0-rc.7/CI.json)
- [V2 verification (7/7)](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/52280820473) · [Deployment recovery (7/7)](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/52280842292) · [Release + A05 12/12 (15/15)](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/52284377384)
- [Browser screenshots (synthetic fixture data)](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/544ea8ce8ac762fc1f4942a8ee499996fdd664ed/archives/v2.0.0-rc.7/screenshots)
- [Historical rc.6 archive](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6)

Owner VMware and site acceptance remain pending in [Issue #13](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/13). PRODUCTION HOLD. Direct upgrades from `rc.4`, `rc.5`, or `rc.6` are supported after taking a pre-upgrade VMware snapshot. The real APT and `needrestart` trigger chain awaits separate qualification.

## rc.6 baseline

rc.6 builds on `rc.5` with Go `1.27.5` and `golang.org/x/net v0.65.0` (`golang.org/x/text v0.45.0`) remediating `GO-2026-7038`, `GO-2026-7049`, `GO-2026-7051`, and `GO-2026-7052`, alongside PR #26 optimizations (stale `rc.3` screenshot removal, reusable `workflow_dispatch` CI flags, Admin caches for `traffic.log` / console snapshots / `build.json`, overview-scoped background traffic polling, and Nginx `location /templates-auth/` deduplication). The exact candidate comes from product commit `eb04541e1f1f6d1fe64070b79c3cf3883edcd5ad`, Tree `f019630c450e6160bdbc37ba7d14a162c12d7aa5`. The archive commit is `11854cff88d3d3ccab448f4edbbb32755285ee84`, built from official Artifact `17685497545` (run `51387479593`).

- [Permanent candidate ZIP](https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6/release.zip)
- [Archive, SHA256 and evidence index](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6/ARCHIVE.md)
- [CI evidence (29/29 PASS)](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6/CI.json)
- [V2 verification (7/7)](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/51107631352) · [Deployment recovery (7/7)](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/51387472812) · [Release + A05 12/12 (15/15)](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/51387479593)
- [Browser screenshots (synthetic fixture data)](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6/screenshots)
- [Historical rc.5 archive](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/bd41fcbf55fa0da99cb2748d84558eebbd656580/archives/v2.0.0-rc.5)

Owner VMware and site acceptance remain pending in [Issue #13](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/13). PRODUCTION HOLD. Direct upgrades from `rc.4` or `rc.5` are supported after taking a pre-upgrade VMware snapshot. The real APT and `needrestart` trigger chain awaits separate qualification.

## rc.5 baseline

rc.5 delivers the four-page Native TypeScript product console (overview, upstream configuration, shared connections, and system diagnostics) with Neutral light, dark, and system themes, real polling, and configuration recovery. It preserves the rc.4 API, preflight, and recovery contracts. The exact candidate comes from product commit `2d04265bae20d3e63e4034e605d77753775caddf`, Tree `8404c701300183bbd726510e03d2d91fee2dd9a9`. The archive commit is `bd41fcbf55fa0da99cb2748d84558eebbd656580`, built from official Artifact `16497487024` (run `48737935143`).

- [Permanent candidate ZIP](https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/bd41fcbf55fa0da99cb2748d84558eebbd656580/archives/v2.0.0-rc.5/release.zip)
- [Archive, SHA256 and evidence index](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/bd41fcbf55fa0da99cb2748d84558eebbd656580/archives/v2.0.0-rc.5/ARCHIVE.md)
- [Main engineering CI 17/17](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/bd41fcbf55fa0da99cb2748d84558eebbd656580/archives/v2.0.0-rc.5/CI.json)
- [Independent A05 12/12 and three Ubuntu amd64 direct rc.4 → rc.5 upgrades](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/48739570000)
- [Packaged Admin screenshots](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/bd41fcbf55fa0da99cb2748d84558eebbd656580/archives/v2.0.0-rc.5/screenshots)
- [Historical rc.4 archive](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/d90309de3142b41c00276691f5d2d18d2cee0cc0/archives/v2.0.0-rc.4)

Owner VMware and site acceptance remain pending in [Issue #13](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/13). PRODUCTION HOLD. The real APT and `needrestart` trigger chain awaits separate qualification. Post-rc.5 builds on `main` use Go `1.27.5` and `golang.org/x/net v0.65.0` (remediating `GO-2026-7038`, `GO-2026-7049`, `GO-2026-7051`, and `GO-2026-7052`), while the immutable `rc.5` archive remains pinned to `2d04265bae20d3e63e4034e605d77753775caddf`.

## rc.4 baseline

RC4-A adds safe startup, network retry and transactional recovery. RC4-B adds health aggregation, advanced evidence, a compact console and read-only maintenance policy detection. The exact candidate comes from product commit `dca34e4aeb1c4467f46552363dc693fddfba2768`, Tree `05eee4ca6f1b0ab54f405ce82a868136fb069039`. The archive commit is `d90309de3142b41c00276691f5d2d18d2cee0cc0`. This guide was updated separately after candidate qualification.

- [Permanent candidate ZIP](https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/d90309de3142b41c00276691f5d2d18d2cee0cc0/archives/v2.0.0-rc.4/release.zip)
- [Archive, SHA256 and evidence index](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/d90309de3142b41c00276691f5d2d18d2cee0cc0/archives/v2.0.0-rc.4/ARCHIVE.md)
- [Main CI and native packages](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/47188038098)
- [Independent A05 12/12](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/47289980142)
- [Historical rc.3 and rollback reference](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/d1ce5efda2e064494cfe6e22c6128c4ed28a3689/archives/v2.0.0-rc.3)

Owner VM and site acceptance are pending. PRODUCTION HOLD. The controlled restart test covers systemd and synthetic WSS recovery. The real APT package-upgrade trigger chain awaits separate qualification.

## rc.3 changes

- Separates diagnostics from Config Helper and uses server-clock freshness.
- Replaces the console sidebar with a full-width Graphite toolbar and compact status panels.
- Enables direct management on a uniquely identified trusted IPv4 subnet for fresh installs, with the original access policy retained on upgrade.
- Adds explicit, signed nginx.org dependency preparation for Jammy and an official-image guest qualification job.

## Changes since the PR #8 site candidate

The rc.2 candidate ships only the supported Go runtime, Nginx configuration and
current management assets. Package assembly selects exact files and verification
rejects extra entries, missing entries, duplicates and non-regular files. The
older runtimes remain available from their pinned Git objects for testing and
migration qualification.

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
on a pull request. Pull request runs package under the head commit SHA. Manual
`workflow_dispatch` runs require `version` and `tree`, and accept
`run_startup_a05=true` to run the 12-case QEMU startup matrix. For a manual run
select the approved source ref and pass the expected full Tree SHA and
`v2.0.0-rc.N` or `v2.0.0`. The workflow has read-only GitHub contents permissions
and publishes run Artifacts.

```bash
source_ref=${APPROVED_SOURCE_REF:?Set the approved branch or tag}
version=${APPROVED_VERSION:?Set the approved release version}
sha=$(git rev-parse "$source_ref^{commit}")
tree=$(git rev-parse "$sha^{tree}")
gh workflow run release-preparation.yml --ref "$source_ref" -f "version=$version" -f "tree=$tree"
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

Use a full clone and the CI-pinned Go 1.27.5, Node 24 and Python 3.12+ toolchains (historical `rc.1`–`rc.5` archives were built with Go 1.27.4).
The [historical manifest](../tests/qualification/baselines.tsv) pins each source
commit, tree and package version. No download of an old Actions Artifact is
required.

| Command | Output |
|---|---|
| `bash tests/qualification/build-baselines.sh archive-v1 > v1.tar` | The fixed V1 Git archive with its original tests |
| `bash tests/qualification/build-baselines.sh original` | Source-bound builds in `original-dist/` |
| `bash tests/qualification/build-baselines.sh prior` | Source-bound builds in `prior-dist/` |
| `bash tests/qualification/build-baselines.sh rc1` | Merged-main rc.1 in `rc1-dist/`, with build parameters and hashes |
| `bash tests/qualification/build-baselines.sh rc2` | Exact merged rc.2 in `rc2-dist/`, independently of the [rc.2 archive](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/archive/v2.0.0-rc.2) |
| `bash tests/qualification/build-baselines.sh rc3` | Exact merged rc.3 in `rc3-dist/`, independently of the [rc.3 archive](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/archive/v2.0.0-rc.3) |
| `bash tests/qualification/build-baselines.sh rc4` | Exact merged rc.4 in `rc4-dist/`, independently of the [rc.4 archive](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/archive/v2.0.0-rc.4) |
| `bash tests/qualification/build-baselines.sh rc5` | Exact merged rc.5 in `rc5-dist/`, independently of the [rc.5 archive](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/archive/v2.0.0-rc.5) |
| `bash tests/qualification/build-baselines.sh rc6` | Exact merged rc.6 in `rc6-dist/`, independently of the [rc.6 archive](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/archive/v2.0.0-rc.6) |
| `bash tests/qualification/build-baselines.sh rc7` | Exact merged rc.7 in `rc7-dist/`, independently of the [rc.7 archive](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/archive/v2.0.0-rc.7) |

Historical V2 builds use detached worktrees and the corresponding commit's
original release builder. Archive `BASELINE.txt` and `SHA256SUMS` with any
downloaded historical package to preserve its provenance beyond the Actions
retention period. The reviewed PR #10 head archive and the archived main merge
are distinct builds even though their source trees match.
