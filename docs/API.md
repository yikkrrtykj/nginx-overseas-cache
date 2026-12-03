# Management HTTP API

These routes are served by the current Go Admin. Legacy paths and snapshot formats remain compatibility interfaces for existing installations and clients.

Content type is JSON. The API accepts the paths below under both `/api/` and `/api/v2/`. Host and socket-peer address are validated before authentication. POST requires an Origin equal to the request origin, including scheme and port. All requests and responses use same-origin credentials and no-store semantics. The status `ok` flag identifies business success.

| Method | Path suffix | Auth | Request and result |
|---|---|---|---|
| GET | `session` | Optional | `authenticated` boolean |
| POST | `login` | No | `username`, `password`; issues an HttpOnly Strict session cookie |
| POST | `logout` | Session | Revokes this session |
| GET | `status` | Session | `status` with availability, timestamp, aggregate WebSocket counts and group details |
| GET | `traffic` | Session | `traffic` from the latest 512 KiB of safe access log, six 5-minute upstream request samples |
| GET | `config` | Session | `config` with hostnames, channelId, accountId and tokenPresent, plus `csrfToken` |
| POST | `config` | Session and CSRF | `originHost`, `cdnHost`, `channelId`, `accountId`, optionally `token`; redacted config and backup ID |
| POST | `rollback` | Session and CSRF | `backup` identifier; redacted restored config and a new backup ID |
| POST | `password` | Session and CSRF | `currentPassword`, `newPassword`; revokes all sessions |
| POST | `discover` | Session and CSRF | `sourceUrl`, optionally `evidenceUrl`; validated metadata, candidates and parameters supplied by scan input or redirect |

State-changing operations with CSRF require `X-CSRF-Token`. Nonces bind to a session, expire after 10 minutes, and are consumed once. Invalid input returns 400, missing session 401, origin/nonce/peer errors 403, login budget exhaustion 429. A replacement nonce is returned after an authorized mutation when the session is still active.

Status readers accept fanout snapshot `version: 1` and `version: 2`. V2 adds `state`, `reconnects`, `queueOverflows`, `slowDisconnects`, `goroutines` and group `upstreamReady`, `generation`, `connectedSeconds`, `queuedMessages`, `reconnects`. When `available` is false, counts have no live meaning and groups are empty. Both file age and generation timestamp must be current.

Public renderer paths are managed by Nginx. Admin and Fanout expose `/metrics` and `/healthz` via their local management listeners. Only local peers can read Fanout metrics. Admin metrics require local or authenticated access. Metric names are stable under `overseas_fanout_` and `overseas_admin_`. Local delivery latency describes time from receiving a frame from the upstream socket to completing the downstream socket write. It excludes the overseas round trip.

## `GET /api/v2/diagnostics`

An authenticated local Admin read. The reply contains `diagnostics.schemaVersion`
(currently 2), `serverTime`, `generatedAt`, optional `ageMs`, and `freshness` with `COLLECTING`, `FRESH`, `STALE`, `UNKNOWN`, `UNAVAILABLE` or `FAIL`. It includes architecture and verified installed build independently of the live sample, optional uptime and cache capacity, and fixed transaction, snapshot and per-service observations. `observedAt` is an individual timestamp and `sampleFailed` marks retention after a failed refresh. `UNVERIFIED` indicates a protected snapshot that has yet to pass a deep comparison. Requests take no parameters (HTTP 400). The authenticated HTTP 200 response carries the diagnostic availability verdict. No raw unit output, credentials, arbitrary paths or business identifiers are returned.

An active managed process includes an `executableIdentity` verdict. `UNKNOWN` means the restricted sampler could not compare the live executable with the installed file. The service row still shows whether systemd reports it running. A privileged Doctor check can verify the comparison locally.

RC4-B adds `health` to the authenticated reply. The existing schema v2
fields, including the legacy 20-second `freshness` verdict, retain their
meaning. Consumers can display `health.sample` for freshness and
`health.state` for system health. `health.phase` describes collection or
recovery independently. See [RC4-B qualification](RC4-B-QUALIFICATION.md)
for the fields, evidence boundaries and alert ordering.

Traffic sample totals (requests, response bytes and cache statuses) cover
`windowFrom` to `windowThrough`. `sampleBounded` flags log tail truncation.
The request trend uses six five-minute buckets over the same window.
