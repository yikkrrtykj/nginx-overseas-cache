# RC4-B health and console qualification

The RC4-A engineering baseline is commit
`273e78efbb944debb5b87ba680df8fbeb9df9ebd`, Tree
`34ef0d02fea11bf5a10efe05545e3a44abf97243`. Track RC4-B in #19 and
real Owner hardware, Renderer and OBS/CEF acceptance in #13.

## Read contract

| Field | Type | Source and meaning |
| --- | --- | --- |
| `health.state` | enum | `healthy`, `warning`, `error`, `unknown` evaluated by Admin |
| `health.phase` | enum | `steady`, `collecting`, `recovering` |
| `health.sample` | object | Overall fast sample timing on the current server clock |
| `health.services[]` | array | Fixed ID, lifecycle, image identity and individual evidence |
| `health.checks[]` | array | Gate, installation, configuration including pending-start, and original snapshot |
| `health.alerts[]` | array | Stable ID, severity, component, reason code, evidence and UI target |
| `health.disk` | object, optional | Cache filesystem capacity based on statfs |
| `rendererConfigured` | boolean, optional | Boolean-only parse of protected Renderer settings |
| `management` | object, optional | Configured policy type and live LAN/loopback or explicit scope, result, reason, time and authorization |
| `recovery` | object, optional | Allowlisted phase, time and current-transaction flag from the boot-scoped record |
| `status.quality` | object, optional | Upstream readiness and recent growth of valid Fanout v2 counters |

Evidence states are `current`, `retained`, `aging`, `expired` and
`unknown`, with an optional `observedAt`, `ageMs` and `sampleFailed`.
Fast data ages after 30 seconds and expires after 60 seconds. A confirmed
diagnostic service failure raises an immediate error. Gate and original
snapshot use the 125-second window. The legacy `freshness` field keeps its
20-second threshold. Fanout status uses 10 seconds and recent Nginx traffic
uses 60 seconds. Two seconds of future timestamp tolerance handles small
server clock steps. The Go zero time conveys missing evidence.

Config Helper is socket activated. Recovery is a conditional oneshot. A
successful completed oneshot and an idle unit have distinct lifecycle states.
Admin, Fanout, Nginx and the diagnostics sampler are long-lived. Config Socket
has its own listening state. Systemd `NRestarts` counts automatic restarts.

Running images can be `verified`, `mismatch`, `unverified` or
`not-applicable`. Verification compares file identity across a stable PID
observation. The sampler may lack access to `/proc/<pid>/exe` across service
users, and the observation does not constitute a cryptographic measurement.
A confirmed mismatch survives subsequent unavailable evidence. The data
plane, ACL, TLS and Recovery Gate use their existing controls.

Alerts sort by error before warning and then by ID. Erroneous service state,
active transaction, confirmed snapshot failure or absence, a blocked gate,
expired fast evidence and cache capacity below the hard lower bound all
reach L1. Recovering and historical service state are marked separately.
Business readiness and counter growth stay separate from local service
lifecycle. A successfully handled LAN move remains available in advanced
diagnosis without a persistent alert.

Disk space pressure is `(total - available) / total`. It includes reserved
blocks and uses 75% and 90% alert thresholds plus the 64 MiB availability
floor. Where block counts permit, `usedBytes = total - free` and
`reservedBytes = free - available`. Doctor deep inspection reports
allocation inside the cache directory.

## Evidence

Standard verification covers Go, race, vet, Chromium, dependency review,
release reproducibility and install tests. The release-preparation run
records the candidate SHA, Tree, artifact ID and SHA-256, then uses the same
artifact for native verification and the 12-job A05 matrix. A05 separately
records the fixed #18 harness SHA and Tree. Synthetic console screenshots
from the compiled UI are in the browser artifact.

B12 records Admin startup, listener, validated TLS and authenticated
diagnostics readiness after each of ten rejected upgrades on Jammy. Restore
time is the first observation after the installer returned and the original
file checks are verified. The timestamps are upper bounds on readiness.
The original RC4-A [first attempt](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/47059427550/job/144091681485)
and [successful retry](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/47059427550/job/144094898828)
remain the historical comparison.

PRODUCTION HOLD remains in effect through Owner authorization and site
acceptance. Candidate packages are workflow artifacts.
