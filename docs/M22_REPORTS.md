# ORBITAL M22: Audit report export (PDF and Markdown)

Status: implemented. No new dependency, no backend, no external API, no AI-generated assessment. PDF export works offline.

## 1. Use
After **Run habitat audit**, the audit card shows **Export PDF** and **Export Markdown**. The file is generated in the browser and saved locally as `<layout>-audit-report.pdf` or `.md`. If the layout or thresholds have changed since the audit, the button says so, and the report states it at the top.

## 2. Contents (report format 1.0)

| Section | What it shows | Source |
|---|---|---|
| Header | Title, layout, **audit date** (`auditedAt`), report generation time, **report version** (`ORBITAL audit report 1.0`) | Audit result |
| 1. Summary | **Overall score**, status, finding counts, rooms, rooms with a route; category score table with how each was scored; the status rule | Audit result |
| 2. Mission and habitat configuration | Crew, **mission length**, site, storeys (table when multi-storey), habitat size, exits, vertical connections, floor area and volume per crew | Audited layout snapshot, audit metrics |
| 3. Rooms: scores and risk classification | One row per room on every storey: type, area, errors, warnings, **room score**, **risk** (Unsafe, Caution or Safe), evacuation route, and stress-test **resilience** when a current stress test exists | Audit findings and routes, stress test |
| 4. Hazards and findings | Hazards grouped by rule (severity, count, **affected rooms**), then every finding: rule, severity, description, rooms, **evidence** (measured value and threshold) and recommended action | Audit findings |
| 5. Evacuation routes | Rooms with a route, narrow passages, longest route, group estimate with its formula, rooms without a route, and a route table | Audited routes |
| 6. Optimizer recommendations and applied corrections | Goal, search status, every suggestion with why, improves, may worsen, and its state (**Applied** to the current layout, Rejected, Not applied) | Last optimizer run in this session |
| 7. Emergency simulation (stress test) | Habitat resilience, site, emergency room; per scenario the window, score, score with response, rooms affected, lowest crew health and notes (response, load shedding, evacuation); the stress test's recommendations | Last stress test in this session |
| 8. Thresholds and assumptions used | Every layout rule, life-support limit and stress-test setting with its value and whether it is the default; fixed rule inputs (conflict pairs, quiet and noisy zones, grid, category maxima, stair and ladder costs); statement that all are prototype assumptions | Threshold snapshot taken at audit time |

**Room score** (derived and labelled in the report) = 100 − *points per error* × errors − *points per warning* × warnings naming the room, with the audit's own deductions and a floor of 0. Risk is Unsafe with any error, Caution with any warning, otherwise Safe. Findings about the whole habitat are not counted against a room.

## 3. How the report stays faithful to the audit
- **Exact inputs:** it is built from the audit result object, the **exact layout JSON the audit ran on** (kept by the app) and the **thresholds snapshot taken at audit time**. Later edits never leak into the report; they make it **stale**, and the report says so.
- **No re-simulation:** the builder (`src/report/auditReport.ts`) is pure and re-simulates nothing. Optimizer and stress-test results are included exactly as their panels hold them, each marked stale when it no longer matches the layout, options or thresholds. A stale stress test is not used for room resilience.
- **Tested against the engines:** the score, breakdown, finding count, route count, room count and group evacuation estimate are checked against the audit and egress engines.
- **Incomplete results:** a missing optimizer run or stress test, a failed stress test, a layout without rooms, and an audit without findings each get an explicit sentence instead of an empty section.

## 4. PDF writer (`src/report/pdf.ts`)
- **No dependency:** a small PDF 1.4 writer using the base-14 fonts **Helvetica** and **Helvetica-Bold** with WinAnsi encoding. These are built into every PDF reader, so nothing is embedded or downloaded and it works offline.
- **Layout:** A4 portrait with 46 pt margins; headings, paragraphs, tinted notes, key-value lists, bullet lists and tables. Table cells wrap, long words split, numeric columns are right-aligned, rows are striped, and header rows repeat after a page break. Every page has a "Page i of N" footer that also repeats the disclaimer.
- **Text:** converted to WinAnsi. Characters without a glyph get a readable stand-in (₂ → 2, ≤ → <=, → → ->); anything else becomes "?".
- **Deterministic:** the same report gives the same bytes. The layout was checked visually by rendering pages with an independent PDF reader (PyMuPDF).
- **Large habitats:** a 200-room habitat produces 33 pages, 492 KB, in about 20 ms.

## 5. Files
- **New:**
  - `src/report/auditReport.ts`: report model.
  - `src/report/markdown.ts`.
  - `src/report/pdf.ts`.
  - `src/report/download.ts`.
  - `src/report/report.test.ts`: 21 tests.
  - `docs/M22_REPORTS.md`.
- **Changed:**
  - `src/App.tsx`: keeps the threshold snapshot with the audit result, collects the panel summaries, and exports.
  - `src/components/ResultsPanel.tsx`: export buttons.
  - `src/components/OptimizePanel.tsx`: `onSummary`.
  - `src/components/StressTestPanel.tsx`: `onResult`.
  - `src/styles.css`, `README.md`, `docs/TEST_PLAN.md`.

## 6. Limitations
- **Optimizer and stress test:** included only if they were run in this browser session; they aren't saved with the layout. "Applied" means applied to the layout as it is now; an undone suggestion shows as not applied.
- **Plain PDF only:** text, tables and (since M23) a vector plan of each storey; no 3D image. Fonts are limited to Helvetica, so non-Latin text shows as "?".
- **No PDF/A or tagged PDF:** the PDF isn't archival or tagged for screen readers. The Markdown version is the accessible text alternative.
- **Thresholds are per browser:** a report from another machine may use other thresholds; the report lists the ones it used.
- **Derived room score:** a summary of the audit findings, not an independent assessment. Like every score in ORBITAL, it is a prototype heuristic, not a certification.
