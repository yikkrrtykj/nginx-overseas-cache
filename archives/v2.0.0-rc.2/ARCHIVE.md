# V2.0.0-rc.2 merged-main candidate archive

V2 ENGINEERING COMPLETE / ISOLATED PASS / READY FOR SITE ACCEPTANCE / PRODUCTION HOLD.

| Item | Value |
|---|---|
| Product commit | `1994eba3caa118f467c6aee594271a90bab33235` |
| Product tree | `fd4b4bbf61db0c7e3bb80045ce81f89f8b4e62a9` |
| Parent 1 and parent 2 | `66d2a488646f142edafb68e50884b155dea5d03c` and `d636d92779df0cd3435735d7b514cd35eae97e8e` |
| Manual trigger workflow commit | `77dc48483f9bb22e7f0cba1b2e58be20e828dee8` |
| Actions Artifact | [15300779828](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/46239230319/artifacts/15300779828) |
| Artifact ZIP SHA256 | `afc529a6341d71ffbf073cd2152a5543fb59b8a62d92f864506fc6baa9559fc3` |
| Linux amd64 tar.gz SHA256 | `64d85c374228ab81180a62286d8a09a3a033cb369901bfcb215f08497cdc966a` |
| Linux arm64 tar.gz SHA256 | `ef7d3251ae4ac6efda4c00a0bfbcacec0575ae8ac0b090080597dc041b602972` |
| Build command | `bash scripts/build-release.sh v2.0.0-rc.2` |
| Build toolchain | Ubuntu 24.04 runner image 20261122.23.1, Go 1.27.4, Node 24.22.3, npm 11.19.1 |
| Reproducibility inputs | `SOURCE_DATE_EPOCH=1795938107` from the product commit, Linux amd64/arm64, `CGO_ENABLED=0`, Git-exported source and locked Go/npm dependencies |

`release.zip` preserves the byte-for-byte merged-main Actions artifact.
Verify `sha256sum --check --strict SHA256SUMS` in this directory after fetching the archive ref.
Extract `release.zip` and check the enclosed `SHA256SUMS` from the extracted directory.
The release includes `build.json`, the CycloneDX SBOM and licenses in each native package.

`site-acceptance-source.tar.gz` holds the pinned Renderer observer, npm lockfiles and site instructions.
`CI.json` preserves exact workflow event, source commit, result and job lists. `REVIEW.md` preserves review and alternative security records.
Site acceptance is tracked in #2, #4, #6 and #7. Use the associated instructions within a separately authorized site window.

Restore this archive from the dedicated Git ref with `git fetch origin archive/v2.0.0-rc.2`.
The source commit is also reachable from main. If rebuilding, check out the full product SHA in a clean full-history checkout, verify the Tree and use the toolchain and build command above.
Compare the rebuilt tarball hashes with `RELEASE-SHA256SUMS`. The Git archive preserves the original ZIP bytes independently of Actions expiration.

Historical identities remain separate. [Merged rc.1 artifact 15280369651](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/46190187087/artifacts/15280369651) was built from the first parent. [PR HEAD rc.2 artifact 15298916811](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/46232788581/artifacts/15298916811) was built from the second parent.
