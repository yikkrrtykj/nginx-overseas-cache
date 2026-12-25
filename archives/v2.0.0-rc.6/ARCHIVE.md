# v2.0.0-rc.6 merged-main candidate archive

GO 1.27.5 & X/NET V0.65.0 SECURITY REMEDIATION · RELEASE/CI/ADMIN/NGINX OPTIMIZATIONS MERGED · MAIN ENGINEERING & RECOVERY 14/14 PASS · RELEASE & A05 MATRIX 15/15 PASS (TOTAL 29/29) · SITE ACCEPTANCE PENDING · PRODUCTION HOLD.

| Item | Value |
| --- | --- |
| Product merge | eb04541e1f1f6d1fe64070b79c3cf3883edcd5ad |
| Product tree | f019630c450e6160bdbc37ba7d14a162c12d7aa5 |
| Official candidate Artifact | [17685497545](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/51387479593/artifacts/17685497545) |
| Original ZIP SHA-256 | 4b45db574ebbde302a08b087da053025ec044a36d86fdad7632aee56b8a1de41 |
| Linux amd64 SHA-256 | 08b6057739bcf9ce3eaf5ed08e02fb7ff62408b42c87d5007d35c4f33542c753 |
| Linux arm64 SHA-256 | db32e07087e996b5eb0db3790b6de5f60bc5d77eea66214d23a3d7509a2e2c47 |
| V2 verification (7/7) | [run 51107631352](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/51107631352) |
| Deployment recovery (7/7) | [run 51387472812](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/51387472812) |
| Linux release preparation + A05 (15/15) | [run 51387479593](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/51387479593) |
| Pinned A05 Harness | 8bf64963940f3a1fd620a329de005226edd844a2 (Tree a3f5c1ea47e98fa644aac4a9c66758e8a63c1a20) |
| Browser screenshot Artifact | [17568266755](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/51107631352/artifacts/17568266755) |
| Historical rc.5 archive | [bd41fcbf55fa0da99cb2748d84558eebbd656580](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/bd41fcbf55fa0da99cb2748d84558eebbd656580/archives/v2.0.0-rc.5) |
| Historical rc.4 archive | [d90309de3142b41c00276691f5d2d18d2cee0cc0](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/d90309de3142b41c00276691f5d2d18d2cee0cc0/archives/v2.0.0-rc.4) |

## Changes since v2.0.0-rc.5

- **Security (PR #25)**: Upgraded CI-pinned Go toolchain from `1.27.4` to `1.27.5` and `golang.org/x/net` from `v0.63.0` to `v0.65.0` (`golang.org/x/text` `v0.44.0` → `v0.45.0`), remediating `GO-2026-7038`, `GO-2026-7049`, `GO-2026-7051`, and `GO-2026-7052` (verified clean by `govulncheck@v1.11.0`). Added oversized DNS label regression checks in `internal/netguard`.
- **Optimizations & cleanup (PR #26)**: Removed stale `rc.3` screenshots (~142.8 KB) from packages; replaced dead CI branch checks with `workflow_dispatch` switches (`compare_rc4`, `run_startup_a05`); added inode/size/mtime-keyed caches for `traffic.log`, diagnostics console snapshots, and `build.json` (with deep-clone isolation and no file I/O under lock); skipped periodic `/api/v2/traffic` polling outside `#overview`; and removed the verbatim duplicate `location /templates-auth/` block in Nginx.
- **Docs & baselines (PR #25)**: Synced release/qualification documentation and `tests/qualification/baselines.tsv` through `rc.5`.

`release.zip` is the original Actions ZIP. Its own `RELEASE-SHA256SUMS` is stored separately from this archive's `SHA256SUMS`. The architecture-specific build manifests are extracted from the checked tarballs, and the SBOM inside the amd64 tarball was verified to list `Go runtime go1.27.5`, `golang.org/x/net v0.65.0`, and `golang.org/x/text v0.45.0`, with no `docs/screenshots` entries packaged.

The screenshots in `screenshots/` come from the `V2 verification` Chromium run (`console-before-after` Artifact `17568266755`) using compiled production assets served by the Go Admin test fixture with synthetic isolated business and failure state data.

Use [OWNER-ACCEPTANCE.md](OWNER-ACCEPTANCE.md) for the `rc.4` / `rc.5` → `rc.6` VMware, real Renderer, and OBS checklist. Site acceptance, the real APT and `needrestart` trigger chain, and production authorization remain pending in [Issue #13](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/13).
