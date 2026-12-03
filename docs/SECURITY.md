# Permissions and security

| Boundary | Effective permissions |
|---|---|
| Nginx renderer | Allowlisted LAN IPv4/IPv6. The root redirect runs after Nginx access checks. Browser WebSocket Origin must match the renderer authority. |
| Fanout | Loopback listener under the `overseas-fanout` account. Nginx replaces destination headers. Outbound WSS verifies TLS and pins validated public DNS answers. |
| Admin | `overseas-admin` account, CIDR and Host checks, no forwarding-header trust, Secure cookies over TLS, same-origin POST and session-bound CSRF. |
| Diagnostics sampler | Fixed systemd-managed command, read-only system paths, AF_UNIX only, bounded CPU/memory and reduced capabilities. Only Admin's group can read the root-owned snapshot. |
| Mutation service | Unix socket owned by Admin, mode 0600. The separate root helper accepts only typed config read, apply and rollback. Nginx command paths and arguments are fixed. |
| Credentials | PBKDF2-SHA256, 600,000 rounds for new records, password hashing concurrency limit, five-attempt per-address limit, expiring bounded sessions. |

The V1 renderer URL shape includes a token, including in some authenticated asset paths. Keep port 23333 on the trusted renderer network. Browser history and cached metadata may hold these paths. Restrict access to the Nginx cache and configuration directories. WebSocket snapshots and metric labels never store the raw token. The dedicated Nginx traffic log contains route categories, time and counts. It omits URLs, headers and client addresses. Standard Nginx renderer error logs are suppressed because they can contain token paths. Data-plane failures appear as HTTP status counts and helper audit events.

Admin discovery accepts HTTPS port 443 and DNS names, validates all resolved addresses, dials a validated numeric address and verifies SNI against the hostname. Every redirect uses the same gate. It disables environment proxies, inherits no client cookies or Referer, and caps response headers, body size, redirects, requests and wall time. The explicit discovered Token is returned only to the authenticated operator for transferring the new renderer configuration.

Nginx authenticates the TLS peer with the system CA file and configured origin name. Nginx resolves named upstream pools during config load or reload. Admin validates public resolution before applying new hosts. Deploy egress controls appropriate to the site if origin DNS is outside administrative control.

Settings and backups are root-only. The Admin password is user-owned mode 0600 inside a 0700 state directory. The Linux unit does not run the web server as root. Cache bypass uses request credentials, query strings and ranges, and the upstream's response caching headers remain effective.

The relay pins the Gorilla WebSocket fix for [GO-2026-6278](https://pkg.go.dev/vuln/GO-2026-6278). The Go dependency checksum is generated from the exact Git tree. CI resolves modules and scans the finalized dependency set.

## Management reachability

Fresh installations only select an unambiguous RFC1918 prefix carried by the default IPv4 interface. The initial prefix and device are pinned. Admin binds the specific assigned address and checks the socket peer CIDR on each request. Forwarding headers have no authority. L3 firewalls and access VLANs remain responsible for preventing other networks from reaching the listener. HTTP sessions and credentials rely on the trusted-LAN boundary. Use HTTPS or a loopback SSH tunnel across networks outside that boundary.

## Operations evidence

See [Doctor export scope](OPERATIONS.md), [Renderer evidence boundaries](RENDERER-ACCEPTANCE.md)
and [artifact verification](RELEASE.md). The authenticated diagnostics route
reads a root-published snapshot from a fixed runtime directory. It accepts no
paths, commands or arguments and cannot activate the Config Helper. It returns fixed service names, result enums, numeric counters and
release provenance. The CLI never exports raw logs or the private key.
Owner-approved independent security qualification continues under Issue #9.

V2 archives enforce the versioned file allowlist before native extraction.
Signed-off checksum and source evidence still establish archive provenance.
Historical packages are built from verified Git objects in detached worktrees
on disposable runners. Historical Python dependencies are scoped to the
fixture environment and approved V1 rollback hosts.

## RC4-B diagnostic data

The authenticated diagnostics response publishes bounded IDs, verdicts,
timestamps and listener scope. The recovery record is read from a fixed
root-owned regular file and validated against boot, age and pending transaction
evidence. It exposes no address, transaction path, journal text or credentials.
Listener observations are scoped to the current Admin process. Access,
CAP_DAC_READ_SEARCH and the sampler sandbox retain the existing configuration.
