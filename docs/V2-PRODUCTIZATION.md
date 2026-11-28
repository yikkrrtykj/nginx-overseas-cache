# V2 productization and acceptance matrix

Tracking issue [#9](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/9).
The implementation baseline is main `fb3d2820b18c6b95c4bb439ded7cac62a26bec30`,
tree `80f07ab40058ebf66c5a2c5c4fd3000c0a6462bb`. Requirements come from V2
[#2](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/2),
[PR #3](https://github.com/yikkrrtykj/nginx-overseas-cache/pull/3), and installation
reliability [PR #8](https://github.com/yikkrrtykj/nginx-overseas-cache/pull/8).
Exact candidate run and independent review outcomes are recorded in the
productization Draft PR.

| Requirement | State | Implementation and acceptance |
|---|---|---|
| Nginx HTTPS upstream, proxy, cache bypass and partitioning | Complete in baseline | Nginx config and installed request/cache probes. Configuration stays compatible with V1. |
| Fanout grouping and strict upstream generation | Complete in baseline | `internal/fanout` and synthetic protocol suites. The productization changes leave this implementation and Go runtime dependencies unchanged. |
| Queue, message, peer and upstream bounds | Complete in baseline | Go regression and compare fixture, including a paused reader. Hour-scale evidence in closed #5. |
| Authenticated Admin API and config discovery | Complete in baseline | Existing Go Admin and protected configuration Unix socket. |
| Protected atomic configuration and rollback | Complete in baseline | Config Helper, lock, sealed transactions, recovery regression. |
| Site ACL, SSH and HTTPS | Site required | Native lab isolates allowed/rejected management VLANs, loopback, SSH forwarding, valid and invalid TLS. Confirm #6 with the approved VLAN/ACL, address and certificate. |
| Cross-reboot and same-boot installation recovery | Complete in baseline | Recovery setup from PR #8. Candidate runs on 24.04/26.04 QEMU and native amd64/arm64. |
| Install, upgrade, repeat install, V1 rollback and uninstall | Implemented in productization | Shared prerequisites and explicit install phases. Validate V1, original V2, invalid config, retention and downgrade. #7 still requires site evidence. |
| Deployment Preflight (F1) | Implemented; site network observation external | Package hashes, platform, Nginx build, ports, state, permissions, ACL/TLS and optional DNS/TLS checks. |
| Doctor (F2) | Implemented; partial runtime visibility | Versioned JSON and protected bundle. Root can inspect private metadata. Older package version and unobservable process fields display UNKNOWN. No raw log export. |
| Renderer harness (F3) | Implemented; site required | Synthetic protocol and Chromium fixture run separately. Real Renderer #4 and OBS/CEF require approved test resources. |
| Upgrade discovery | Deliberately deferred | Compare the installed manifest with verified release preparation evidence. No background updates or remote lookup. |
| Overview and Connections (F5) | Implemented | Existing strict TypeScript Graphite view, queue, client/ack and reconnect telemetry, installed and runtime diagnostic state. |
| Cache & Traffic (F5) | Implemented; partial byte attribution | HIT/MISS/BYPASS/STALE, observed response bytes, timestamped request sample window and actual filesystem capacity. Wire bytes and remote network usage remain unavailable in the current log schema. |
| Local builds, main verification, recovery dispatch | Implemented in productization | Exact source and reproducible packages. Recovery runs can be dispatched when the workflow lands. |
| Release preparation (F6) | Implemented; authorization required for publication | Dual native validation, tarball SHA256, CycloneDX, licenses, source manifest and notes. Formal Release requires separate authorization. |
| Maintenance documentation and Issue acceptance (F7) | Implemented; site required | [Operations](OPERATIONS.md), [Renderer](RENDERER-ACCEPTANCE.md), [release](RELEASE.md), [site checklist](PREPRODUCTION-SITE-CHECKLIST.md). #2 remains open through remaining site checks. |

## Compatibility

| Target | Support and evidence |
|---|---|
| Ubuntu 24.04 amd64 | Standard systemd install, release lab and QEMU recovery |
| Ubuntu 26.04 amd64 | Standard systemd install and QEMU recovery |
| Ubuntu 24.04 arm64 | Native preparation/lifecycle and same-boot recovery |
| Ubuntu 26.04 arm64 | Linux arm64 package; Ubuntu 26.04 guest reboot evidence is amd64 |
| Nginx | 1.19.3 minimum with HTTP proxy, cache and SSL modules. Ubuntu 22.04 stock Nginx is outside the baseline. |
| Chromium | Playwright-pinned version in CI; actual site Renderer and OBS/CEF separately qualified |
| Legacy migration | Pin V1, initial V2, historical recovery and merged-main rc.1 in `tests/qualification/baselines.tsv`. Verify and extract or rebuild them with `tests/qualification/build-baselines.sh`. |

## Authorization and evidence

`CODEX SECURITY REVIEW UNAVAILABLE / OWNER APPROVED ALTERNATIVE SECURITY QUALIFICATION`.
[Original PR #8 audit](PR8-ALTERNATIVE-SECURITY-QUALIFICATION.md) is historical
verification. New diagnostics, browser evidence, and release changes require
independent Code Review and alternative independent security review on the
candidate. The [PR #8 acceptance records](https://github.com/yikkrrtykj/nginx-overseas-cache/pull/8)
remain linked as baseline evidence.

Site acceptance requires the exact release SHA and a maintenance scope, approved
Renderer test channels/accounts, the management VLAN/ACL and certificate chain,
and approved upgrade/rollback window and thresholds. Until confirmed, retain
`SITE ACCEPTANCE PENDING / PRODUCTION HOLD`.

V2 is the supported fresh install. See [retirement scope and regression
mapping](LEGACY-RETIREMENT.md) for checkout cleanup and rc.2 package
qualification. The site gate in this matrix applies to both release candidates.
