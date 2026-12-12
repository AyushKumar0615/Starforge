# M25 — proposed scope (no dependency on `origin/main`)

**Status: a proposal for the owner, not an approved plan. Nothing here has been started.**

M24 is parked as **partially complete** (see [HANDOVER/CURRENT_STATUS.md](HANDOVER/CURRENT_STATUS.md) §0).
Every M25 item below was chosen so that **none of it needs Mohit's branch**, none of it touches the nine
files in the merge conflict set more than M24 already does, and none of it is work the merge would redo.

**The test that enforces this:** `src/safety/contracts.test.ts` fails if any M25 work writes a replacement
module, egress or evacuation engine under any name. Keep it passing and M25 cannot drift into merge work.

**Every threshold in this document is a prototype assumption chosen by the team.** Nothing here is derived
from, or claims compliance with, a NASA, ESA or any other standard.

---

## Entry conditions

| | |
|---|---|
| Local head | `7ea0446e5ede0ac0eae1c64ac7fe6c4c815150d8` |
| Uncommitted | all of M24 — **the owner must decide whether to commit it before M25 starts** |
| Tests | 646 pass (619 unit + 27 perf), 33 skipped (27 perf-mode + 6 blocked contracts) |
| Build | `tsc --noEmit` clean, `npm run build` clean |

**M25 should not begin until the owner answers one question:** commit the M24 work, or keep it uncommitted?
Starting M25 on top of an uncommitted M24 means a single working tree holding two milestones, and no way to
undo one without the other. This is the only real risk in the plan.

---

## M25.1 — Finish what M24 could not verify *(small, highest value)*

The two UI states the browser pane could not reach, and the gap that caused it.

1. **Walk `UI_REGRESSION_CHECKLIST.md` §T.3 and §T.5 by hand** in a normal browser: load the 3-deck demo,
   confirm the "Stair or lift blocked" row names **Main stair** and never the Cargo lift or Service riser,
   and confirm the "n already stranded" cell. Both are unit-tested; neither has been seen on screen.
2. **Replace the `confirm()` on "Load 3-deck demo" with the app's own confirmation UI.** It is the reason
   an automated browser cannot drive the Floors dialog, and the same `confirm()` blocks storey deletion.
   A small in-dialog confirm makes the whole dialog testable and is better UI besides.
3. **Give the door-state `<select>` an accessible name.** It is reachable and labelled by its wrapping
   `<label>`, but it surfaces in the accessibility tree only by its value, unlike the other controls.

## M25.2 — Second exit *(medium; unblocks real safety work)*

`validate.ts:35` enforces **exactly one exit** (`exits.length !== 1`). That single line is why:

- every egress emergency strands every room on a single-storey layout, so the scenarios cannot tell good
  layouts from bad ones there;
- the "n already stranded" state is unreachable;
- the only recommendation the model can give for a blocked exit is "add a second exit on another wall" —
  advice the editor then refuses to let the user follow.

`safety/scenarios.ts` is **already written per-exit** and handles several exits correctly today. The work is
in the editor and the validator, not the engines.

**Done when:** a layout can hold 1–4 exits, the audit and egress engines use them all, the stress panel
shows a meaningful spread between one-exit and two-exit layouts, and every saved one-exit layout still
loads and scores exactly as before.

## M25.3 — Demo readiness *(small, do before any judging)*

4. Walk the whole of `UI_REGRESSION_CHECKLIST.md` once, in Chrome **and** one other browser.
5. Check `DEMO_SCRIPT.md` still matches the app after M24 — the stress panel gained a section.
6. Confirm the README screenshots are not stale.

## M25.4 — Only if time remains

7. **Bundle size.** `Habitat3DView` is 732 kB (199 kB gzipped) and already split; the main bundle is 584 kB
   and is not. Worth measuring before changing anything.
8. **`evaluationKey` omits `building`** (D-039, deliberate). Revisit only if the optimizer is ever allowed
   to move rooms across storeys. Not before.

---

## Explicitly NOT in M25

| Out of scope | Why |
|---|---|
| The merge (D-01) and everything downstream — D-04, D-05, D-06, D-07a, D-09a, D-10 | Needs the branch |
| D-02's last three file moves | The files are not here |
| D-047's "module passage closed" and "module isolated" | Need C-1 and C-2 — see [M24_CONTRACTS.md](M24_CONTRACTS.md) |
| D-043 group evacuation | Needs C-3 (`planEvacuation`) |
| D-07b fire-growth modelling | On hold by the owner, pending measured validation |
| Writing any of the three engines here | Forbidden for this milestone; `contracts.test.ts` fails if it happens |

## Rules that stay in force

- Do not merge, commit, push or deploy without the owner's explicit approval in that conversation.
- Never lower a threshold, assertion or benchmark limit to make a test pass.
- No paid APIs, hosting or datasets. No backend. No AI-generated safety numbers.
- No certification claims. Prototype assumptions stay labelled as assumptions.
- Preserve saved-layout compatibility: `SCHEMA_VERSION` stays 1 unless a decision says otherwise, and
  `src/staleKeys.test.ts` makes a new scenario field a compile error until it is keyed.
