# PR #12 review evidence


Source https://github.com/yikkrrtykj/nginx-overseas-cache/pull/12#issuecomment-7245808317

<!-- codex-pull-request-review-summary -->
<!-- codex-review-state:v1 {"code_review":{"commit_sha":"d636d92779df0cd3435735d7b514cd35eae97e8e","has_any_findings":false,"has_unresolved_findings":false,"status":"completed"},"security_review":{"commit_sha":null,"has_any_findings":null,"has_unresolved_findings":null,"status":null}} -->

<details>
<summary><strong>Codex Review Summary</strong>: ✅ Completed</summary>

This comment shows the latest Codex review activity on this pull request.

| Review | Status | Commit | Review trigger |
| --- | --- | --- | --- |
| 📝 **Code Review** | ✅ **Completed** <relative-time datetime="2026-11-29T07:41:24.881812Z">2026-11-29T07:41:24.881812Z</relative-time> | `d636d92` | Draft marked ready |



<details> <summary>ℹ️ About Codex in GitHub</summary>
<br/>

[Your team has set up Codex to review pull requests in this repo](https://chatgpt.com/codex/cloud/settings/general). Reviews are triggered when you
- Open a pull request for review
- Mark a draft as ready
- Comment "@codex review" or "@codex security review".

Codex reacts with 👀 while any review is running, comments if it has suggestions, and reacts with 👍 once all reviews finish with no findings.

</details>

</details>


Source https://github.com/yikkrrtykj/nginx-overseas-cache/pull/12#issuecomment-7251785786

<!-- codex-review-receipt:v1 -->

Codex Review: Didn't find any major issues. Can't wait for the next one!

**Reviewed commit:** `d636d92779`

<details> <summary>ℹ️ About Codex in GitHub</summary>
<br/>

[Your team has set up Codex to review pull requests in this repo](https://chatgpt.com/codex/cloud/settings/general). Reviews are triggered when you
- Open a pull request for review
- Mark a draft as ready
- Comment "@codex review".

If Codex has suggestions, it will comment; otherwise it will react with 👍.




Codex can also answer questions or update the PR. Try commenting "@codex address that feedback".
            
</details>


Source https://github.com/yikkrrtykj/nginx-overseas-cache/pull/12#issuecomment-7251816592

<!-- codex-review-receipt:v1 -->

Codex Review: Didn't find any major issues. Breezy!

**Reviewed commit:** `d636d92779`

<details> <summary>ℹ️ About Codex in GitHub</summary>
<br/>

[Your team has set up Codex to review pull requests in this repo](https://chatgpt.com/codex/cloud/settings/general). Reviews are triggered when you
- Open a pull request for review
- Mark a draft as ready
- Comment "@codex review".

If Codex has suggestions, it will comment; otherwise it will react with 👍.




Codex can also answer questions or update the PR. Try commenting "@codex address that feedback".
            
</details>


Source https://github.com/yikkrrtykj/nginx-overseas-cache/pull/12#issuecomment-7251833687

## Owner-approved alternative security qualification

**PASS · 0 unresolved actionable findings.** Exact HEAD `d636d92779df0cd3435735d7b514cd35eae97e8e`, Tree `fd4b4bbf61db0c7e3bb80045ce81f89f8b4e62a9`. The independent [security-focused review receipt](https://github.com/yikkrrtykj/nginx-overseas-cache/pull/12#issuecomment-7251816592) and [ordinary Code Review receipt](https://github.com/yikkrrtykj/nginx-overseas-cache/pull/12#issuecomment-7251785786) are both on the final commit.

| Control | Observed evidence |
|---|---|
| Package contents and provenance | The explicit [31-file allowlist](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/d636d92779df0cd3435735d7b514cd35eae97e8e/scripts/release-files.txt) is checked on both archives. The native verifier checks checksums and the allowlist before extraction, followed by package commit, Tree, platform, SBOM and four command versions. Rebuilding from the exported commit produced identical archive checksums. |
| Historical fixture integrity | [Pinned Git manifest](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/d636d92779df0cd3435735d7b514cd35eae97e8e/tests/qualification/baselines.tsv) fixes four commits and trees. V1 tests extract a verified Git archive. Historical V2 builders use dedicated detached worktrees. Native upgrade uses the rebuilt initial V2 and exact merged-main rc.1 packages. |
| Privilege and credentials | Candidate release workflow has read-only contents permission and disables persistent checkout credentials. Native fixtures verify TLS validation, protected key mode, management allow and deny paths, and sanitized evidence. The temporary main dispatch workflow was retired from its standalone branch after the successful dispatches. |
| Rollback and recovery | Installer locked transactions, production units and Recovery Gate are unchanged by this diff. Native V1 rollback and current upgrade passed. Ubuntu 24.04 and 26.04 guests and all same-boot recovery jobs passed. |
| Verification tools | Go race, vet, govulncheck, Gitleaks, npm audit, Bash checks, ShellCheck, systemd validation, and Chromium tests on the final commit. |

[Final native qualification](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/46232788581) · [Final recovery qualification](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/46232788575) · [Final standard verification](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/46232788620). Site gates #4, #6 and #7 remain open. PRODUCTION HOLD.

