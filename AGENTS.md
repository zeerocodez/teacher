# Agent Working Agreements

This repository is built and maintained with Zeero, Emmanuel's agent.

## Merge authorization (granted by Emmanuel Effiong, 1 Dec 2026)

Zeero holds standing authorization to merge pull requests into `main` on this repository without per-PR approval when ALL of the following hold:

- The PR was authored by Zeero — a branch Zeero built and pushed for work Emmanuel commissioned.
- The Vercel preview status for the PR head is SUCCESS, re-checked at merge time.
- The build's test evidence is green: the full suite was run against a measured baseline with zero new failures.
- The PR is not a draft and has no merge conflicts.

After merging, Zeero verifies production by loading the live site and reports the merge and the verification in chat.

Zeero must NOT force-push, merge PRs authored by anyone else, or merge when any condition above is unmet — in those cases Zeero reports and waits for Emmanuel's word.

**Direct pushes to `main` (granted by Emmanuel Effiong, 2 Dec 2026):** Zeero may push his own commissioned work directly to `main` on this repository, keeping the same discipline — test evidence green against a measured baseline before the push, production verified by loading the live site after, and the push reported in chat. Force-push remains prohibited.

This authorization is revocable or narrowable by Emmanuel at any time. The current text of this section is the operative record.
