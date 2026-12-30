# v2.0.0-rc.7 merged-main candidate archive

POST-RC.6 CACHE/CLOCK/CONSOLE/INSTALLER FIXES MERGED · MAIN ENGINEERING & RECOVERY 14/14 PASS · RELEASE & A05 MATRIX 15/15 PASS (TOTAL 29/29) · SITE ACCEPTANCE PENDING · PRODUCTION HOLD.

| Item | Value |
| --- | --- |
| Product merge | 7e48c29f6dd6b5845ca0f4a8e8e7f1bd7e7ad898 |
| Product tree | 6837f09fa9dcd7b06a70a979ce0b3d310e6bde5e |
| Official candidate Artifact | [18044178907](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/52284377384/artifacts/18044178907) |
| Original ZIP SHA-256 | 2bacf46d17558b5cd2a50ea4f904fabc4094a1f47c70fd0e10cbc05376b7e209 |
| Linux amd64 SHA-256 | c15b2d8ab5a9c38e0fc80ba7255c7ffb07d5b5db310c6f067d5c7646084dcfb0 |
| Linux arm64 SHA-256 | f32c818fc14fd1953fe341aeb058f5e4a9d578ce1e1c136e42686fd69f410d6c |
| V2 verification (7/7) | [run 52280820473](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/52280820473) |
| Deployment recovery (7/7) | [run 52280842292](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/52280842292) |
| Linux release preparation + A05 (15/15) | [run 52284377384](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/52284377384) |
| Pinned A05 Harness | 8bf64963940f3a1fd620a329de005226edd844a2 (Tree a3f5c1ea47e98fa644aac4a9c66758e8a63c1a20) |
| Browser screenshot Artifact | [18044616060](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/52280820473/artifacts/18044616060) |
| Historical rc.6 archive | [11854cff88d3d3ccab448f4edbbb32755285ee84](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6) |
| Historical rc.5 archive | [bd41fcbf55fa0da99cb2748d84558eebbd656580](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/bd41fcbf55fa0da99cb2748d84558eebbd656580/archives/v2.0.0-rc.5) |
| Historical rc.4 archive | [d90309de3142b41c00276691f5d2d18d2cee0cc0](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/d90309de3142b41c00276691f5d2d18d2cee0cc0/archives/v2.0.0-rc.4) |

## Changes since v2.0.0-rc.6

- **Cache & polling review (PR #28)**: Fixed overview traffic refresh when returning during a background poll; tightened non-overview API outage detection; excluded future traffic entries after a clock correction within the same 5-minute bucket; consolidated traffic, build identity, and console snapshot caches into `internal/ops/filecache`; simplified `tests/qualification/build-baselines.sh` `rcN` matching and removed the obsolete `QUAL_RC4_B_PERF` block from `tests/qualification/lab.sh`.
- **Audit fixes & regressions (PR #29)**:
  - Enforced the 50 ms / future-`mtime` guard on `filecache.Cache.Store` (and `nil` / regular-file checks on `Load`/`Store`) to prevent pinning racy same-size, same-`mtime` in-place overwrites.
  - Fixed `qualityTracker.observe` backward clock jump recovery (reset `growth` and re-baseline on backward `GeneratedAt`, bound `now.Sub(q.growth[i])` to `[-2s, 15s]`).
  - Escalated non-overview transport outages (non-`RequestError` failures on both `status` and `diagnostics`) to `api-unavailable` while preserving HTTP 503 partial-failure semantics.
  - Fixed `discover()` so an initial discovery failure does not lock manual configuration validation or save (`if (identified) reidentify = true`).
  - Guarded core service `stale` tone on `entry` existence so `COLLECTING` / initial missing samples render `unknown` instead of `stale`.
  - Aligned management policy and ready listener labels (`pinned-lan`, `fixed-lan`, `loopback-ready`, `listener-ready`).
  - Stripped disk-sourced `Health` and `Management` before caching console snapshots, preserved `State = Fail` in `preserveMismatch`, changed logrotate `size 20M` to `maxsize 20M`, guarded `prepare-nginx.sh` `nginx -t` with `command -v nginx`, updated `docs/OPERATIONS.md` button wording (`查看诊断`), and noted post-`rc.6` updates in `README.md` / `docs/RELEASE.md`.

`release.zip` is the original Actions ZIP. Its own `RELEASE-SHA256SUMS` is stored separately from this archive's `SHA256SUMS`. The architecture-specific build manifests are extracted from the checked tarballs, and the SBOM inside the amd64 tarball was verified to list `Go runtime go1.27.5`, `golang.org/x/net v0.65.0`, and `golang.org/x/text v0.45.0`, with no `docs/screenshots` entries packaged.

The screenshots in `screenshots/` come from the `V2 verification` Chromium run (`console-before-after` Artifact `18044616060`) using compiled production assets served by the Go Admin test fixture with synthetic isolated business and failure state data.

Use [OWNER-ACCEPTANCE.md](OWNER-ACCEPTANCE.md) for the `rc.4` / `rc.5` / `rc.6` → `rc.7` VMware, real Renderer, and OBS checklist. Site acceptance, the real APT and `needrestart` trigger chain, and production authorization remain pending in [Issue #13](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/13).
