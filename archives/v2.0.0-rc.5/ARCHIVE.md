# v2.0.0-rc.5 merged-main candidate archive

UI-R2 / UI-R3 MERGED · MAIN ENGINEERING CI 17/17 PASS · FINAL CANDIDATE A05 MATRIX 12/12 PASS · RC.4 TO RC.5 UPGRADE QUALIFICATION PASS · FEATURE FREEZE · SITE ACCEPTANCE PENDING · PRODUCTION HOLD.

| Item | Value |
| --- | --- |
| Product merge | 2d04265bae20d3e63e4034e605d77753775caddf |
| Product tree | 8404c701300183bbd726510e03d2d91fee2dd9a9 |
| Merge parents | fef0eac8a94451ca286924b15bf299f03f4d38b9 and 569ab716d724c079daa6bad745f03c07db04d335 |
| Archive workflow commit | e13744b0098c915a0f231426dc34b97a6880d823 |
| Official candidate Artifact | [16497487024](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/48737935143/artifacts/16497487024) |
| Original ZIP SHA-256 | c3f06a6e48d029ac7af9e6863cbd7ca5c857366583e6d8a717ca724610eb14f7 |
| Linux amd64 SHA-256 | 0f5379a7fa60f4b4ceb9d2a46b9379ff99aadd7f08d23bfc9d4762f18994c56b |
| Linux arm64 SHA-256 | 249f38bce3a59458d7bfe846b313a1bd079d8053c57c467dad0c5794f5387747 |
| Independent A05 and direct upgrade Harness | 940ef96fdf6a08145723ac797a967cfa3d95ed3d (Tree b7180f481cd4097169261d0b8f3c3973f450e356) |
| A05 and separate rc.4 upgrade logs | [run 48739570000](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/48739570000) |
| Packaged Admin Chromium Harness | bec707a018c776fbfd4c60051b049d214311a252 (Tree 9b1e4a03eda4595d2e6e13fceea878c543e212f5) |
| Packaged Admin screenshot Artifact | [16496794758](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/48738714987/artifacts/16496794758) |

release.zip is the original Actions ZIP. Its own RELEASE-SHA256SUMS is stored separately from this archive's SHA256SUMS. The architecture-specific build manifests are extracted from the checked tarballs. Candidate packages carry the SBOM, licenses and operating instructions.

CI.json binds successful jobs to each exact workflow SHA. The main release workflow explicitly skipped startup-a05. The independent harness covers 12 A05 cases across Ubuntu 22.04, 24.04 and 26.04, with fresh and rc.3 upgrades from inactive and failed starting states. The three additional direct rc.4 upgrade cases use immutable archive d90309de3142b41c00276691f5d2d18d2cee0cc0, SHA-256 9dba021f63746f0c80b2ea0263993587adefb1cf849221eedd10770346983d36, and are counted only in the separate upgrade qualification. The archives contain per-case provenance, original runner logs and original guest evidence ZIP bytes.

The screenshots use the actual candidate Admin binary, session authentication and embedded static resources. Business and failure state responses are synthetic. The performance directory records the independent Linux 65-second and Windows 300-second comparisons against rc.4. Those measurements and paired cache screenshots came from the reviewed PR head, which has the identical Product Tree, using fixture input. The screenshots directory contains the separate post-merge package evidence.

Use OWNER-ACCEPTANCE.md for the rc.4 to rc.5 VMware, real Renderer and OBS checklist. The retained tool bundle contains the pinned Renderer observer. Site acceptance, the real APT and needrestart trigger chain, and production authorization remain pending in [Issue #13](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/13).
