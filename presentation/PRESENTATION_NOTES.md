# ORBITAL — StarForge 2026 Round 1 presentation notes

> The project is now named **HABITERRA** (Designing Humanity Beyond Earth). This deck was submitted for Round 1 under the former name, ORBITAL, and is kept unchanged as a historical record. Later decks should use the HABITERRA name, the ◎ mark in `public/favicon.svg` and the tagline.

Team Vincitore · Team leader Ayush · Software track · Problem statement SW-4 (Habitat Layout Creator)

Files in this folder:
- `ORBITAL_StarForge_2026_Round1.pptx`: editable deck, 9 slides, 20 × 11.25 in (the official template's size).
- `ORBITAL_StarForge_2026_Round1.pdf`: exported from Microsoft PowerPoint.

## 1. How the official template was used
- Only a PDF of the template was available (`STARFORGE_TEMPLATE.pptx.pdf`). Each of its 7 pages was rendered with the instruction text removed, and the remaining artwork (logos, frame, characters) became that slide's background. The page size, slide order and artwork are unchanged, and every text box on top is editable.
- The 7 mandatory slides keep the template's order and headings: title, problem statement and opportunity, features, process flow, architecture, technologies, references.
- Two extra slides are added, the maximum the guidelines allow:
  - after slide 3: "The prototype today", with screenshots and measured numbers;
  - after the technologies slide: "Technical feasibility and the 24-hour build plan".
- The template's instruction text (slides 2–6) and the "PPT & Team Guidelines" text (slide 7) were guidance for teams, so they were replaced by content.
- **Fonts:** the template's typeface **Orbit Regular** (Google Fonts, SIL Open Font License 1.1; downloaded from the official google/fonts repository and installed in `~/Library/Fonts`) is used for slide titles and the title-slide fields, as in the template. **Arial**, the template's second font, is used for body text.
  - The PDF embeds both fonts.
  - The PPTX does **not** embed Orbit. On a computer without Orbit, PowerPoint substitutes another font for the titles.
  - **Submission format: the PDF** (decided 2026-11-27). Font embedding in the PPTX was not possible here: this PowerPoint copy is unlicensed and read-only, so it cannot save. The PPTX stays the editable source and shows a substitute title font on computers without Orbit.

## 2. Before submitting: please check
- **Slide 1:** team name VINCITORE, team leader AYUSH (both confirmed by the team), track SOFTWARE, problem statement code SW-4.
- **Team structure (from the Unstop team page, 2026-11-27):**
  - 3 of 4 members: Ayush Kumar (team leader), Mohit Soni and Suman Bhat, all marked verified. 3–4 members is allowed.
  - The rule "at least 1 female member" is met: Suman Bhat (confirmed by the team leader, 2026-11-27).
  - One pending invitation is shown.
  - The template has no member list, so none is on the slides; phone numbers and e-mail addresses are deliberately not included.
- The deck was opened and exported by PowerPoint for Mac. It has not been checked in Google Slides or Keynote.

## 3. Slide-by-slide evidence (where each claim comes from)

| Slide | Claim | Source in the repository |
|---|---|---|
| 2 | Problem wording | SW-4 problem statement (StarForge) |
| 2–3 | Deterministic rules with evidence, threshold and fix | `src/domain/audit.ts` (`finding(... evidence, recommendation)`), `docs/RULE_ENGINE.md` |
| 3, 6 | 23 rule checks | Rule IDs in `src/domain/audit.ts` and `building.ts`: GEO-01/02, AREA-01, REQ-01, CREW-01, MISSION-01, ADJ-01, NOISE-01, EGR-01…06, ACC-01, STR-01…08 |
| 3 | 0–100 over 5 weighted categories | `assumptions.ts` `categoryMax` (geometry 25, space 20, adjacency 15, noise 15, egress 25); deductions −15 per error, −5 per warning |
| 3 | Targets scale with crew size and mission length | AREA-01 (volume ÷ crew), CREW-01 (sleep area), MISSION-01 (storage for mission length) |
| 3 | Layout optimizer, safety rules are hard limits | `src/optimize/search.ts` (deterministic local search), Optimize panel text |
| 3 | Save and compare, JSON import/export | `LibraryDialog.tsx` (tick two layouts to compare), `src/transfer.ts` |
| 3, 4 | 7 zone types, keyboard editing | Add-zone panel; Selected-zone help text |
| 4 (extra) | 65 / 100 UNSAFE, 7/7 zones reach the exit, longest walk 10.3 m / 10 s | Screenshot of the built-in demo layout (Load demo → Run habitat audit) |
| 4 (extra) | −13.3 kPa after a 10 cm² breach (about 5 simulated minutes) | Three-deck demo, room-level physics mission, Experiments panel; simulated prototype value |
| 5 | Dijkstra on a 0.5 m grid | `src/domain/egress.ts` header (8-connected cells, two passes: wide, then all) |
| 5 | Re-analysis after each completed edit | `docs/ARCHITECTURE.md` §9 (`routeSource` freezes while dragging) |
| 6 | No backend; localStorage with a versioned schema | `src/storage.ts`, `SCHEMA_VERSION`, `BACKUP_KEY` |
| 6 | Web Workers for audits, optimizer, forecast | `src/audit/`, `src/optimize/worker.ts`, `src/mission/forecastWorker.ts` |
| 7 | React 19, TypeScript 5.7, Vite 6, Three.js 0.187, Vitest; 3 runtime dependencies | `package.json` |
| 7, 8 | 501 automated tests, all passing; build succeeds | `npm test` and `npm run build`, last run 2026-11-26 (commit cfe756b) |
| 8 | Proposed work: non-rectangular habitats, editable thresholds, layout audit report | Not implemented: habitat shape is typed as `"rectangle"`; thresholds are read-only in the UI (`assumptions.ts`); only missions have a report export |

**Screenshots:** all of them are of the running app (local dev build), taken with headless Chrome:
- the 2D editor with the audit;
- the 3D cutaway, section and exterior views on the lunar surface;
- the hull-breach experiment on the ground deck.

None was edited apart from cropping.

## 4. Speaker notes (also in the PPTX notes pane)
1. **Title.** Introduce the team, the track and SW-4. Everything shown runs today; items for the 24-hour build are marked as proposed.
2. **Problem and opportunity.** The SW-4 failure modes; the gap: tools that draw but don't check; our answer is design and verification in one loop, with evidence for every result.
3. **Features.** The six blue features map one-to-one to the SW-4 expected outcomes; the two gold ones go beyond the brief. Thresholds are prototype assumptions, not NASA or ESA requirements.
4. **The prototype today.** Real screens; the numbers are read from them; simulated values are not hardware measurements.
5. **Process flow.** A closed loop: every completed edit re-runs the audit and the route model, so the score always describes the layout on screen.
6. **Architecture.**
   - A pure TypeScript domain core, with no UI and unit tests.
   - One layout state, with workers for heavy jobs.
   - Browser storage; no backend.
7. **Technologies.** A small, free, open-source stack; 501 tests; nothing to deploy or pay for.
8. **Feasibility and plan.**
   - What already works and its stated limits.
   - Only genuinely new items are in the 24-hour plan, with the last 6 hours reserved for testing and the demo.
9. **References.** Sources the implementation actually uses. No claim of compliance with any standard.

## 5. Rebuilding the deck
The deck is generated by a script (pptxgenjs) from the template artwork and the screenshots. That script and its assets are in the session's temporary folder, not in the repository. Edit the PPTX directly in PowerPoint, or ask for the generator to be added to the repository.
