# M22 audit reports and M23 reliability hardening

Built on `suman` e7afde4 (main e30f466 + HABITERRA + P0 fixes + M19–M21), 12 Dec 2026.

## M22: audit report export

Audit tab → **Audit report** panel:

- **Download Markdown**: one `.md` file with every section; floor plans are embedded as SVG images.
- **Print / Save as PDF**: opens the browser print dialog on a self-contained printable page; choose "Save as PDF". No PDF library is bundled. The PDF has real, selectable text in the system's Unicode fonts (m², m³, O₂, °C render correctly). The page sets its language, uses real headings and table headers, and gives each plan a title and a description, so Chromium's tagged-PDF output stays readable by assistive technology. If a browser blocks printing, the same page is saved as `.html`.
- **Check a report…**: reads a saved Markdown or HTML report and says whether it still matches the layout on screen, a saved layout, or nothing (out of date).

Each report contains traceability details (report format and version, app version, generation and audit times, layout id, a 64-bit fingerprint of the audited layout, and the threshold profile). It also has the status and score with the score breakdown and metrics, hazards and fixes (errors first, with location, evidence and the recommended fix), a room table (findings and evacuation route per room), the evacuation routes table, a floor plan per module and storey, the optimizer suggestions from this session (marked if the layout changed after the search), a stress-test section and the threshold values.

**Stale reports.** The report compares the audited layout with the layout on screen. If they differ, the panel offers a re-run. Exporting anyway asks first and marks the report **STALE** at the top, in the footer and in the traceability details. Saving a layout only stamps `updatedAt`, so it no longer makes the current audit stale.

**Extension points** (`src/report/auditReport.ts`, `ReportInput`). Other work plugs in here without changing the renderers:
- `thresholds: ThresholdProfile`: the active editable profile (M21). If absent, the built-in `ASSUMPTIONS` are listed as "Built-in prototype assumptions".
- `stressTests: ReportSection[]`: stress-test results (M19–M20). If absent, the report says none were supplied.
- `extraSections: ReportSection[]`: anything else, rendered in order.
`ReportPanel` takes `thresholds` and `stressTests` props and passes them through. The app wires them up: the active M21 profile (`thresholdsForReport`: each caution and unsafe bound with its origin, reference and averaging window, then the built-in design assumptions) and the latest stress-test run from the Safety tab (`stressSectionsForReport`: verdict counts, robustness and one row per case, worst first, marked STALE if the layout, thresholds or options changed after the run).

The app version comes from `package.json`, plus the commit when the build host provides one (`VERCEL_GIT_COMMIT_SHA` or `GITHUB_SHA`), injected by `vite.config.ts`.

## M23: reliability

- **Tab-safe saving** (audit DI-01). Before, a save in one tab erased layouts saved in another. Now each save re-reads storage and applies only this tab's own changes to it (`src/persist/merge.ts`, `commitLayouts`, `commitMissions`). If the same layout was changed in both tabs, both versions are kept and this tab's is saved as "… (conflict copy)". An edit beats a delete in either direction. Other tabs refresh their library through the `storage` event, and tell the user if the open layout was changed or deleted elsewhere. Missions work the same way. Operator notes in Mission Control still save their own key without merging (follow-up).
- **File format v2** with explicit upgrade steps and newer-version protection (see FILE_FORMAT.md).
- **Error boundaries** (UX-03) around the 3D view, the Safety, Optimize, Life support, Mission and Audit panels, and Mission Control. A crash shows a message and **Try again**. The rest of the app and the unsaved layout keep working. The Safety panel boundary resets when the layout changes.
- **Deleted-layout audit results.** Audit results per saved layout are cached in memory (`src/audit/auditCache.ts`), so the Layouts dialog no longer re-audits every layout on each change. Entries for deleted layouts are removed, including layouts deleted in another tab. Nothing is persisted, so a reload always re-audits with the current rules.
- **Benchmarks out of the default run** (SQ-01). Wall-clock benchmarks are wrapped in `benchIt` and `benchDescribe` (`src/testing/bench.ts`) and skipped by `npm test`. `npm run test:bench` runs them, and works the same in PowerShell and bash.

Tests: `src/m22m23.test.ts`.
