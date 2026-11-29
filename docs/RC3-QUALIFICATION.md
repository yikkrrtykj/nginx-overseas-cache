# rc.3 engineering qualification

The Owner's rc.2 installation on Ubuntu 22.04.5 amd64 under VMware verifies that installation and the console operated after a manually prepared Nginx package. It also records observed diagnostic interruptions and the need to configure LAN access manually. It provides no real Renderer or OBS evidence. Use [the site acceptance issue](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/13) for the authorized venue window.

The pinned rc.2 [regression reproduction](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/46270105231) independently showed a browser clock 90 seconds fast and repeated slow systemctl samples causing false or prolonged stale UI. The actual cause of an individual field report depends on that host's logs and state.

The [signed Ubuntu 22.04 amd64 guest run](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/46272876216/job/141377908690) recorded the stock 1.18 blocker, verified nginx.org 1.30.8 preparation, fresh direct LAN management before and after reboot, live diagnostic refresh with Config Helper down, V1 upgrade and rollback, and exact rc.2 migration with prior password, ACL, TLS and cache. It also recovered pending configuration and a reset during installation restoration. The explicit support verdict was then promoted in Preflight. The release preparation workflow separately exercises native amd64 and arm64.

## Maintained qualification tools

| Tool | Decision | Reason |
|---|---|---|
| Console and installed lifecycle Playwright drivers | Strict TypeScript with the Node 24 runner | Keep viewport, interaction, permission and V1/V2 browser coverage |
| Renderer acceptance harness | Retain checked-in JavaScript entry for this candidate | Preserves the existing synthetic and authorized-observation command contract and result schemas |
| Python synthetic upstreams, historical V1 comparison and SBOM scripts | Retain in build and test scope | Used by isolated protocols, exact history rebuild, and packaging. Current deployment installs Go binaries |
| Shell boot, lifecycle and recovery harnesses | Retain in the product repository | Qualification needs installer fault boundaries, exact checkout and package hashes. Separate ownership would require an immutable external revision, runner and artifact contract |
| UI selection prototypes | Archive in the exact [rc.2 Git source](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/1994eba3caa118f467c6aee594271a90bab33235/tests/ui-prototypes.mjs) | The selection experiment finished. The current Chromium and native lifecycle jobs verify the chosen console |

Historical benchmark and browser sources remain available from the pinned manifest in `tests/qualification/baselines.tsv`. Existing #5 intensive Fanout evidence remains applicable because this candidate does not change the Fanout core. Archive candidate assets together with their exact build metadata and checksums, then preserve the same source commit, tree and toolchain in Git for future reproduction.
