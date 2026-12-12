# Ready-to-paste start prompt for the new Claude account

Copy everything inside the box into the first message of the new session, opened in the project folder (the working tree that contains the uncommitted M19–M23 work, not a fresh clone).

---

```
You are continuing development of ORBITAL (StarForge 2026, SW-4 Habitat Layout Creator), a browser-only
React 19 + TypeScript + Vite + Three.js app in this folder. Do not restart, rewrite or duplicate existing work.

Before touching any code, read in this order:
  docs/HANDOVER/MASTER_HANDOVER.md
  docs/HANDOVER/CURRENT_STATUS.md
  docs/HANDOVER/DECISIONS_AND_CONSTRAINTS.md
  docs/HANDOVER/ARCHITECTURE.md
  docs/HANDOVER/MILESTONE_HISTORY.md
  docs/HANDOVER/NEXT_STEPS.md
Also read CLAUDE.md if it exists in this folder (git-ignored project instructions).

Then verify the state yourself and report it before changing anything:
  git status --short; git log --oneline -3
  npm install; npm run test:unit; npm run test:perf; npm run build
Confirm that the M19–M23 files exist (e.g. src/thresholds.ts, src/report/, src/mission/stressTest.ts,
src/testing/perf.ts). If they are missing, stop and tell me.

Then continue M23 from docs/HANDOVER/NEXT_STEPS.md §1, in order.

Rules (non-negotiable):
- Zero budget: no paid APIs/services/hosting; no backend; no external APIs; no new dependency for a few lines.
- No AI-generated safety calculations; keep all engines deterministic and pure.
- Thresholds are prototype assumptions; never claim certification or NASA/ESA compliance.
- Preserve all existing features and saved-data compatibility; no unnecessary rewrites.
- Never weaken tests, thresholds or benchmark limits to get green; find the cause.
- Never invent test results; report failures with output.
- Do NOT commit, push or deploy without my explicit approval. Commits (when approved) are authored as me
  with no AI co-author trailer. Never force-push or rewrite history.
- Do not prepare the final demo until I ask.
After each change: run npm run test:unit, npm run test:perf, npm run build, check it in the browser
(npm run dev → http://localhost:5173), and update the docs. Finish with: changed files, test totals,
build status and unresolved issues.
```
