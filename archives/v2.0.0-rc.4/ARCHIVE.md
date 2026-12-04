# v2.0.0-rc.4 merged-main candidate archive

RC4-B MERGED · MAIN ENGINEERING CI 17/17 PASS · FINAL CANDIDATE A05 MATRIX 12/12 PASS · SITE ACCEPTANCE PENDING · PRODUCTION HOLD.

| Item | Value |
|---|---|
| Product commit | dca34e4aeb1c4467f46552363dc693fddfba2768 |
| Product tree | 05eee4ca6f1b0ab54f405ce82a868136fb069039 |
| Merge parents | 273e78efbb944debb5b87ba680df8fbeb9df9ebd and 8f4bf0b8da5f089b6c5c8e6281573e20c479c8ac |
| Archive workflow commit | 7908ac75aa17a011199008a1067918b3eb071e19 |
| Final Artifact | [15766308189](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/47188038098/artifacts/15766308189) |
| Original Actions ZIP SHA256 | 9dba021f63746f0c80b2ea0263993587adefb1cf849221eedd10770346983d36 |
| Linux amd64 SHA256 | 07c37c9661378e71cd6e4fe3191cf75084ac22afeeb29885c219ae7f6f03363d |
| Linux arm64 SHA256 | 2e1addfe45d1621cb141e9c13f138a85e099cc9b81360ef2246b762b5344d4b4 |
| A05 independent harness | d1ca8fd2d24f6a22942324964c4380a661a312ac (Tree 14381902143e25882c34ae9a18b778969c4ddeea) |
| A05 matrix | [12/12](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/47289980142) |

release.zip preserves the original Actions ZIP bytes. The standalone tarballs, release notes and RELEASE-SHA256SUMS come from that ZIP. SHA256SUMS covers the archive files and screenshots. CI.json records workflow attempts, exact tested source, and job links. A05-ARTIFACTS.json and a05-qualification-evidence.tar.gz preserve the 12 artifact bindings and original job logs.

The [first archive attempt](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/47290977044) stopped before publishing because gh refused terminal escape sequences in raw job logs. The corrected archive job writes those unmodified logs to files.

Screenshots use synthetic product UI test data. The [main Chromium Artifact](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/47173830807/artifacts/15758463951) produced eight screenshots. The maintenance summary was captured with the same product Tree in a local Chromium test and synthetic read-only maintenance state.

Extract site-acceptance-source.tar.gz for the pinned Renderer observer and site checklists. Owner VM, true Renderer, OBS/CEF and site acceptance remain pending in [#13](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/13). The controlled batch-restart, daemon-reload and daemon-reexec evidence covers isolated Ubuntu 24.04 and 64 synthetic WSS clients. The real APT package-upgrade trigger chain has yet to be qualified separately.

Retain an Owner VM checkpoint before attempting the approved rc.3 upgrade. An interrupted upgrade uses its own transaction recovery. The installer's rollback command restores the pre-V2 installation snapshot. See RC4-NOTES.md for candidate scope and the previous rc.3 archive for the historical package.
