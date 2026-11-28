# Renderer acceptance

| Evidence class | Entry point | What qualifies |
|---|---|---|
| Synthetic protocol | `tests/qualification/probe.py verify`, `tests/compare_fanout.py` and Go fanout tests | Shared upstream, join/ack, binary fanout, generation, and slow-client budget behavior |
| Simulated Renderer in Chromium | `tests/qualification/lab.sh` on disposable GitHub-hosted runners | Four browser pages, same-group sharing, channel/mode isolation, first visible update, reconnect, rejoin and stale-generation checks |
| Real business Renderer | Authorized observer command below, with an agreed disruption and recovery window | Actual Renderer in an approved test channel, HTTP and WebSocket reconnect, verified state and visible recovery |
| OBS / CEF | Record the CEF/OBS versions and Browser Source settings in the site worksheet | Actual operator-observed recovery in the approved OBS setup |

The isolated release workflow starts a local fixture on the candidate's
loopback, routes test namespaces through the installed Nginx, and injects
upstream shutdown, relay restart, a bounded loopback packet rejection, and client rejoin.
The isolated loopback fault asserts matched TCP packets and uses a short
fixture-only keepalive deadline. These jobs upload sanitized timing counters,
evidence type and browser version.
Slow-reader resource control is exercised by the protocol suite.

For #4, agree on an authorized test environment, expendable channel/accounts,
surface selector, fault operator, maximum recovery time, fixture update pattern,
and CEF/OBS target. Run Chromium with the Renderer URL entered through the
local environment. Use a protected Playwright storage state file if the approved
site requires pre-authentication. Keep credentials out of shell history, CI,
screenshots and the repository. Use the final HTTPS endpoint and approved exact origins. The observer rejects
HTTP redirects and out-of-scope WebSockets. The command writes only event timings
and fixed labels. A surface change alone is observation, and the operator confirms that the
correct live content returned after the fault.

```sh
npm --prefix web ci --ignore-scripts
node web/node_modules/playwright-core/cli.js install chromium
read -rs RENDERER_TEST_URL
export RENDERER_TEST_URL
export RENDERER_TEST_SURFACE='canvas'
export RENDERER_TEST_WS_ENDPOINT='wss://approved-renderer.example/ws'
# Optional exact HTTPS origins, comma-separated, for authorized extra assets
# export RENDERER_TEST_HTTPS_ORIGINS='https://approved-assets.example'
export RENDERER_TEST_OBSERVE_SECONDS=60
# Optional, a local mode-0600 Playwright storage state file
# export RENDERER_TEST_STORAGE_STATE=/approved/local/path
node tests/qualification/renderer-acceptance.cjs real ./renderer-observation.json --authorized-real
unset RENDERER_TEST_URL RENDERER_TEST_STORAGE_STATE
```

For each authorized outage record first valid frame and surface updates before the
fault, fault timestamp, disconnect/reconnect, fresh join/join_res, first verified
new-generation business update, synchronized picture, independent upstream count,
and timeout/success. Repeat with the approved OBS Browser Source and evidence
retention rules. Link only sanitized evidence to the tracker.
