# v2.0.0-rc.3 merged-main archive

RC.3 ENGINEERING COMPLETE / ISOLATED PASS / READY FOR OWNER RETEST / SITE ACCEPTANCE PENDING / PRODUCTION HOLD.

| Item | Value |
|---|---|
| Product commit | e5c71103dbb794b441708ff48958b2758aeaa140 |
| Product tree | b664a7ffd20013e6360744038cd6ca1135963d96 |
| Merge parents | 1994eba3caa118f467c6aee594271a90bab33235 and b6859070c5a1723673932b3c7e5bc62a9c8aeb0a |
| Dispatch and same-boot workflow commit | 3f3dd3298c3b311e32d929bf7396d64b38267ed0 |
| Archive workflow commit | 0d3581377d4dd3832c8546d1682a12a4d6e1493a |
| Release Artifact | [15324804483](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/46299522857/artifacts/15324804483) |
| Original Actions ZIP SHA256 | c4eaaa64fdd61cb0e94822f11cf7aee1f836fbc9b0e6e7ad3fe0cacf27b00bc3 |
| Linux amd64 SHA256 | 46bd4e2a77bfef25a4ce30d60f83e027e88f28428b3699ae65124d8db3514976 |
| Linux arm64 SHA256 | e183f4b469a9d0647ea9aff9e37f845ccedbd38030b1714a4676db432ef2cb26 |

release.zip preserves the original Actions ZIP bytes. The standalone tarballs and RELEASE-SHA256SUMS come from that ZIP. SHA256SUMS covers the archive files. Each architecture includes build.json, the SBOM and licenses. The release job compared two clean builds using the product commit timestamp and locked dependencies.

A VM checkpoint preserves the exact prior rc.2 setup for Owner testing. The installer rollback command targets the first pre-V2 snapshot. Use the package deployment and operations instructions for install, upgrade, Preflight, Doctor and recovery.

Extract site-acceptance-source.tar.gz into a clean directory for the pinned Renderer observer, dependency lockfile and checklists. Follow docs/RENDERER-ACCEPTANCE.md and docs/PREPRODUCTION-SITE-CHECKLIST.md in the approved site window. See [site tracker #13](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/13). The Ubuntu 22.04 guest verification ran on amd64. Native arm64 qualification ran on Ubuntu 24.04.

See the [historical rc.2 archive](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/archive/v2.0.0-rc.2) and the [original PR HEAD candidate](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/46274097521/artifacts/15315227175) for earlier candidates.
