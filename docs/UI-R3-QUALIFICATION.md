# UI-R2 / UI-R3 product qualification

The production design contract is [design.md](../design.md). The approved Native TypeScript reference is [research PR #22](https://github.com/yikkrrtykj/nginx-overseas-cache/pull/22) at `2a675acbdb376af4ffcc153e0a6a6e1d025c5669`. Its screenshots, React comparison and synthetic prototype remain on the research branch. Product tracking is [Issue #23](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/23).

## Production feature and API preservation

| Production surface | Where to find it | Existing contract and qualification |
| --- | --- | --- |
| Session, sign-in and sign-out | Sign-in screen, account menu | `GET session`, `POST login/logout`; session cookie, 401 invalidation and same-origin checks |
| Password change | Account menu | `POST password`, revokes the active session; sensitive inputs cleared |
| Session and write integrity | Existing product API client | Same-origin fetch, per-session CSRF nonce, never retry an ambiguous write automatically, nonce refresh after forbidden response |
| Business readiness and connection counters | Overview | `GET status`: local clients, actual upstream connections, active hubs, acknowledgements and saved upstream connections |
| In-flight connection state | Overview and shared connections | `GET status`: per-group upstream state, handshake state, queue and clients; group identity uses origin, channel, token fingerprint and renderer mode |
| Connection detail | Shared connections drawer | `GET status`: origin, channel, mode, fingerprint, client counts, state, queue, reconnects, generation and connection age; aggregate slow disconnects and overflows are on the overview |
| Access-log sampling | Overview cache panel | `GET traffic`: entries, cache counts, hit ratio, bytes, upstream requests, errors, six real samples, UTC window and truncation state |
| Core and supporting units | Overview and system diagnostics | `GET diagnostics`: Nginx, Admin, Fanout, Diagnostics, Config Helper, Config Socket and Recovery |
| Configuration and recovery evidence | System diagnostics | `GET diagnostics`: install and config transactions, Recovery Gate, snapshot integrity and Nginx recovery |
| Policy state and access | System diagnostics | `GET diagnostics`: LAN and loopback roles, fallback, capacity pressure, maintenance, APT activity and reboot requirement |
| Evidence time, availability and installed build | System diagnostics | `GET diagnostics`: current/retained samples, running executable identity and historical restart counts, install version, architecture and commit |
| Page discovery | Upstream configuration | `POST discover`, existing source and structured validation, client renders masked inputs and safe text only |
| Applied configuration / validation and diff | Upstream configuration | `GET config` and existing validation/confirmation; exact version of configuration fields as rc.4; API-supplied Renderer accesses only |
| Apply and rollback | Upstream configuration | `POST config/rollback`; Helper-backed checks, backup and transactional recovery; history limited to backup IDs disclosed during this session |

API paths use the existing `/api/v2/` prefix. Request shapes and backend handling are described in [API.md](API.md). Product source contains no test fixture credentials or synthetic API, and requires no JavaScript server at runtime.

## Running qualification

| Evidence | Entry point |
| --- | --- |
| Real Go API fixture with built production assets, Chromium, archived V1 comparison | `npm --prefix web ci`, `npm --prefix web run typecheck`, `npm --prefix web run lint`, `npm --prefix web run build`, then `npm --prefix web run browser` |
| Comparable rc.4 measurements and two cache screenshots | Point `OVERSEAS_RC4_BROWSER_ROOT` to the built rc.4 product worktree at `dca34e4aeb1c4467f46552363dc693fddfba2768` (tree `05eee4ca6f1b0ab54f405ce82a868136fb069039`). Each run uses matching Go fixture traffic and a fresh browsing context. The artifact includes API calls, decoded body bytes, compressed resource sizes, browser renderer task duration, JavaScript heap samples and first render timings. The browser reload follows successful fixture authentication. The default sampling period is 65 seconds per version. Set `OVERSEAS_BROWSER_SAMPLE_SECONDS=300` for the extended comparison. |
| Go correctness and static analysis | `go test ./...`, `go vet ./...` and the existing CI race tests |
| V1 compatibility, Ubuntu, amd64/arm64 release dry-run | Existing product and release qualification workflows at the product Draft PR HEAD |
| Recovery, candidate startup and mixed client / DNS cases | Existing recovery QEMU guests and release A05 matrix, on the exact product Draft PR HEAD |

The screenshot matrix uses Chromium loaded through the packaged product server. Targeted health states may override individual fixture responses for deterministic timing. Real daemon restart, DNS, DHCP and 64-client recovery acceptance use separate installed isolated environments. Compare raw screenshots at native widths, and inspect narrow and long-evidence content. Record browser configuration, failed gates and visual exceptions alongside pass counts in the Draft PR.

## Candidate and upgrade

Keep the product PR in Draft during the qualification and review. Once Owner approves the design and expressly authorizes merge, confirm the merge SHA and tree and rerun candidate provenance and install verification at that baseline before producing a proposed `v2.0.0-rc.5`. Carry forward rc.4 preflight checks and documented recovery/rollback behavior. Keep the rc.4 archive available as the retained baseline. Qualify the install and upgrade on isolated supported Ubuntu systems, then schedule Owner site acceptance separately. This stage has no published candidate or production installation. PR #24 merged at `2d04265bae20d3e63e4034e605d77753775caddf` (tree `8404c701300183bbd726510e03d2d91fee2dd9a9`) and was archived as `v2.0.0-rc.5` (`bd41fcbf55fa0da99cb2748d84558eebbd656580`); Owner VMware/site acceptance is tracked in [Issue #13](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/13) and PRODUCTION HOLD remains active.
