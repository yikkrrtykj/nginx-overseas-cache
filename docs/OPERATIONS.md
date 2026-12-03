# Preflight, Doctor and troubleshooting

## Startup recovery and management leases

The managed Nginx unit retries a failed start at a 10-second interval. It uses
the system resolver and the existing upstream, TLS, and cache configuration.
A deliberate `systemctl stop nginx` cancels retries. The Admin and diagnostics
services can operate independently while Nginx is unavailable. A pending install
or configuration transaction still invokes the Recovery Gate before serving.
Inspect a retained transaction with `overseas-ops doctor --deep` and use the
verified package's `install-admin.sh recover` when recovery requires operator action.

An explicit install or authenticated configuration change can start stopped
Nginx after a configuration check. An authenticated configuration read leaves
the service state alone. An installation rollback restores the pre-install
service intent when the snapshot records it. Historical snapshots have the
activation behavior of the earlier installer.

An existing private IPv4 management address remains in service while assigned.
An address from a unique interface can replace it within the original subnet
when the exact subnet is present in the existing ACL or was observed by the
current Admin process. After a cold boot with only broad historical ACLs,
Admin uses loopback until the management interface and subnet can be verified.
Cross-subnet leases, ambiguity, and LAN port conflicts also leave authenticated
loopback access available. The managed policy file, TLS identity and LAN ACL
remain in place. Logs from `journalctl -u overseas-cache-admin` identify the
decision and effective bind. Doctor reports socket ownership and automatic
restart counts. A TLS fallback still requires the configured certificate's
name and trust chain, including when accessed via SSH forwarding.

Run the checks with the exact Linux package extracted alongside its archive and trusted
`SHA256SUMS`. Use the platform binary in the package or the installed command at
`/opt/overseas-cache-v2/bin/overseas-ops`.

```sh
./bin/overseas-ops preflight --archive ../nginx-overseas-cache-v2.0.0-rc.3-linux-amd64.tar.gz --checksums ../SHA256SUMS --json
sudo /opt/overseas-cache-v2/bin/overseas-ops doctor --deep --json
sudo /opt/overseas-cache-v2/bin/overseas-ops doctor --bundle ./doctor.json
```

Inspect the exit status even when using JSON. Zero means no check reported FAIL.
One means a blocking check failed. Two means invalid invocation or output failure.
WARN requests operator attention. UNKNOWN means the data was absent, outside the
inspection budget, stale, or could not be verified. NOT_APPLICABLE denotes an
inapplicable check or an optional probe with no authorized destination. Root locally
can observe systemd PID identity, protected state and process statistics. Missing
privilege remains visible through UNKNOWN. Prefer JSON for the complete counters,
metadata and service results.

| Check | Evidence and limits |
|---|---|
| Platform | See the README for currently qualified Ubuntu baselines on Linux amd64 and arm64. Verify Nginx build flags, systemd and required system commands. |
| Package | SHA256 of the specified native archive matches the supplied manifest. Obtain the manifest and Artifact provenance independently of the host. |
| Targets and disk | Protected root-owned directory roots, minimum 64 MiB free on each target. Size snapshots and caches for the actual deployment. |
| V1/V2 | Versioned release provenance in `build.json`, local Renderer directive shape, known listener ports and observed owners. Older V2 packages without the manifest have UNKNOWN version in the report. |
| Management | Known Admin environment assignments, explicit non-loopback ACL plus TLS or trusted HTTP opt-in, and protected certificate/key file metadata. Confirm the effective site configuration when systemd overrides are present. Do not share key paths or certificate contents. |
| Deployment journals | Observe pending install and config entries and the original snapshot. A pending transaction is a blocker. `--deep` compares sealed snapshot contents without exporting the archive. |
| Recovery | Observe root-owned gate files and systemd Requires/After. A missing or degraded gate needs the installation/recovery runbook. |
| Doctor | Fixed services, last systemd Result, PID/RSS/CPU time/FDs, release-vs-running binary identity, typed Fanout counters and freshness, cache volume. Cache byte measurement is bounded and requires `--deep`. |
| Nginx and upstream | Passive mode performs no external network checks. In an authorized environment only, `--nginx-test` invokes `nginx -t -q` (Nginx can open logs or resolve configured names), and `--upstream-host allowed.example` performs bounded DNS and verified TLS to port 443. No HTTP request is issued. |

The command does not install dependencies, alter settings or restart services.
`--bundle` creates one 0600 JSON file exclusively at the operator-supplied path.
It contains versioned typed state and fixed diagnostic messages. Passwords, tokens,
cookies, keys, business frames, raw journal lines and upstream URLs are outside
the schema. Provide only the bundle if support needs an attachment. Examine any
manual journal or process output locally and redact it separately.

## Console sampling

System identity stays visible during collector outages. Use the server sample time, section age and last-record markers when one source is slow. A missing first sample shows collecting during initialization, then unavailable. Stale data remains visible with an age marker. A valid failed check is distinct from an unreadable check. Snapshot presence, seal verification and a failing check have separate labels. An operator can run `doctor --deep` for large snapshots that exceed the automatic verification limit (32 MiB or 4,096 entries).

Doctor checks which process owns the approved LAN listener. If the configured address is present but the port is unavailable, installation prints the loopback URL and the Admin journal records the bind error. Resolve the conflict and verify the printed policy from the approved network.

Sampler health is available with `systemctl status overseas-cache-diagnostics` and `journalctl -u overseas-cache-diagnostics`. Config Helper is socket-activated and can normally be inactive. Sampler service memory is bounded to 64 MiB with a 20% CPU limit.

## Responding to service failures

1. Run Doctor locally before changing state. For a failed recovery service, inspect
   the unit Result and preserve the journals and sealed snapshots.
2. When a pending installation is observed, quiesce config operations and use the
   verified package's `sudo bash scripts/install-admin.sh recover`. Confirm both
   transaction records are absent, unit states are valid, and the active binaries
   match the installed release before resuming site traffic.
3. When there is a config-only pending record, use the same supported recovery
   entry point. Check the Nginx config and that the expected settings apply.
4. A version mismatch, invalid seal or repeated recovery failure needs the site
   rollback decision. Record status and the protected snapshot location locally.
   Follow the [deployment recovery lifecycle](DEPLOYMENT.md).

## Console health

The overview shows Nginx, Fanout and Admin alongside current alerts. Use
“展开排查” to open the relevant advanced diagnostic. A standby Config Helper
or Recovery Service can be normal. A running version marked unverified
can be checked with `sudo overseas-ops doctor --deep`. The Doctor and local
journal remain the detailed sources for transaction and recovery procedures.

The advanced maintenance summary is informational. An enabled schedule
raises a deployment preflight warning. Use
`sudo overseas-ops doctor --json` for the timer, APT activity and reboot
details. During a bulk restart, follow Nginx’s actual listener and an
application request, the authenticated Admin API and a Renderer frame
through the Fanout relay. See [Event Maintenance](DEPLOYMENT.md#event-maintenance).
