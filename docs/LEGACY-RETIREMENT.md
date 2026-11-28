# Legacy runtime retirement

Tracking [#11](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/11).
V2 is the supported product for new installs. Historical V1 checkout and test
sources are preserved in Git. Configuration, credentials, cache, existing
rollback assets and snapshots on upgraded hosts stay within the migration
contract.

| Path | Disposition | Current use or replacement |
|---|---|---|
| `admin/server.py`, `admin/static/` | DELETE / ARCHIVE | Go Admin and packaged Graphite console replace the V1 server and five static files. |
| `ws-fanout/ws_fanout.py`, `ws-fanout/requirements.txt` | DELETE / ARCHIVE | Go Fanout replaces the runtime and production dependency. Historical fixture environments still install the pinned requirement. |
| `systemd/overseas-cache-admin.service`, `systemd/ws-fanout.service` | DELETE / ARCHIVE | Packaging now selects the current `systemd/v2/` units and drop-in explicitly. |
| `tests/test_admin.py`, `tests/test_ws_fanout.py`, `tests/test_admin_ui.cjs` | MIGRATE / ARCHIVE | CI runs the original tests inside the verified V1 archive. |
| `tests/browser_v1.py`, `tests/browser.cjs` | MIGRATE / RETAIN | V1 comparison loads a verified Git archive into an isolated fixture directory. The existing Chromium V2 and visual comparison assertions remain in place. |
| `tests/bench_v1_loopback.py`, `tests/compare_fanout.py` | RETAIN | Comparison driver uses the V1 runtime from the verified archive and the candidate Go binary. |
| `scripts/install-ws-fanout.sh`, `scripts/change-upstreams.sh` | RETAIN | Compatibility entry point into the V2 installer and the installed Go Config Helper, respectively. |
| `scripts/install-admin.sh`, `nginx/`, `cmd/`, `internal/`, `web/` | RETAIN | Current runtime, configuration, transaction and recovery paths. |
| `tests/qualification/`, Python build metadata and SBOM tools | RETAIN / MIGRATE | Test fixtures and packaging tools. Baselines are validated against full object IDs before use. |
| `.github/workflows/v2.yml`, `scripts/build-release.sh` | MIGRATE | V1 job takes its sources from Git history. Release assembly and verification enforce the V2 package file list. |

Exactly 10 retired runtime/configuration files and three historical test files
leave the product checkout. The archived unit, browser, performance, migration,
rollback, recovery and site test coverage continues in the existing workflows.
Native release qualification covers the initial V2 and merged-main rc.1 as
separate upgrade sources. The release package contains Nginx config, V2 unit
definitions, four Go binaries, current install scripts, documentation, licenses
and build metadata.

## Dependencies and archival provenance

Go 1.27.4, Node 24/npm, Python 3.12+ and standard Linux build tools are used
during construction and testing. A fresh V2 target uses Nginx, systemd, CA
certificates and the host commands listed by Preflight. There is no target
Python or venv dependency in the V2 service set. A V1 rollback uses the
existing site assets and does not install a new V1 from the current package.

The [historical manifest](../tests/qualification/baselines.tsv), the merge and
review SHAs, deterministic build recipes, and per-archive checksums are the
archive index. Use [release preparation](RELEASE.md) to reproduce or obtain
the correct package, and [deployment](DEPLOYMENT.md) for the supported
migration and recovery path. See #4, #6 and #7 for site gates.
