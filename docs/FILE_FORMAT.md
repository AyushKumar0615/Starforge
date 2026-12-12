# Layout File Format and Import/Export

HABITERRA can save layouts to `.json` files and read them back. Everything happens in the browser: export uses a normal file download, and import uses the browser's file picker. No server is involved.

## Workflow

Open **Layouts** in the top bar.

- **Export one layout:** press **Export** on its row. The browser downloads `habiterra-<layout-name>-<YYYY-MM-DD>.json`.
- **Export all:** press **Export all (n)**. The browser downloads `habiterra-layouts-<YYYY-MM-DD>.json`.
- **Import:** press **Import JSON…** and choose a file exported by HABITERRA (or by ORBITAL, its former name). A green message lists what was imported and any renames. A red message explains why the file was rejected.

Only **saved** layouts can be exported. Press **Save** first to include unsaved changes.

## File structure

Files are UTF-8, pretty-printed JSON (2-space indent), so they can be read and diffed by hand.

The format id `orbital-layouts` dates from the project's former name, ORBITAL. It is kept unchanged so that every file exported before the rename still imports.

```json
{
  "format": "orbital-layouts",
  "schemaVersion": 3,
  "exportedAt": "2026-11-19T14:48:50.198Z",
  "scenarios": [
    {
      "id": "6a79ec7e-…",
      "name": "Lunar outpost",
      "crewSize": 4,
      "missionDurationDays": 180,
      "habitat": { "shape": "rectangle", "width": 12, "length": 8, "clearHeight": 2.4 },
      "exits": [{ "id": "exit-1", "position": { "x": 0, "y": 4 }, "width": 1 }],
      "zones": [
        { "id": "z-sleep", "type": "sleep", "name": "Crew quarters",
          "rect": { "x": 8, "y": 0, "width": 4, "length": 3 }, "notes": "optional",
          "door": { "side": "south", "offset": 2 } }
      ],
      "createdAt": "2026-11-19T14:20:00.000Z",
      "updatedAt": "2026-11-19T14:45:00.000Z"
    }
  ]
}
```

A single-layout export is the same structure with one entry in `scenarios`. Each entry is stored exactly as it is in the browser, so names, notes, ids, exits, zones and timestamps all survive a round trip unchanged. Units are metres. The origin is the habitat's top-left corner; a zone's `x`/`y` is its top-left corner and `length` is its vertical size. An exit's `position` is the centre of the opening, on the boundary. The full model is described in [DATA_MODEL.md](DATA_MODEL.md).

## Validation on import

The whole file is rejected, and nothing is imported, if any of these apply:

- It is not valid JSON, is larger than 5 MB, or lacks `"format": "orbital-layouts"`.
- `schemaVersion` is not `1`, `2` or `3`. Older files are upgraded on import, one version at a time (see below). Files from a newer version are refused with a message saying so, rather than partly loaded.

### Version 2 (M23, 12 Dec 2026)

Version 2 files and storage are upgraded to version 3 on read. The layout shape is unchanged; the version marks files that may carry the multi-module fields (`modules`, `moduleConnections`, `coreIsolated`, `habitat.supports`, exit `hatches`/`state`/`kind`, door `state`, zone `equipmentKg`). Builds that only read version 1 refuse these files instead of loading the core module and writing it back without its modules. On the first read of version 1 browser storage, an untouched copy is kept under `orbital.layouts.v1-backup`. Storage written by a newer version is left untouched and saving is turned off in that tab. Upgrades are explicit steps in `upgradeScenarios` (`src/storage.ts`).

### Version 3 (12 Dec 2026)

Exports and browser storage are written as version 3. Zone ids and names must be non-blank, and `createdAt`/`updatedAt` must be strict ISO 8601 date-times such as `2026-01-31T12:00:00.000Z` (real calendar dates, explicit `Z` or `±hh:mm` zone). The 2 → 3 upgrade trims zone ids and names, gives a blank name its zone type's label and a blank or clashing id a fresh id, and rewrites any date that `Date.parse` understands in `toISOString` form. Before older browser storage is first rewritten, an untouched copy is kept under `orbital.layouts.v<N>-backup` (for example `orbital.layouts.v2-backup`). Every vertical connection's `floorIds` must name existing storeys (`ground` or a declared floor id), each once.

Migrations live in `src/persist/migrations.ts` as an ordered list of steps (`from` n → `to` n + 1). A future format change adds one step there; `SCHEMA_VERSION` follows the last step.
- `scenarios` is empty or has more than 500 entries.
- Two layouts in the file share an `id`.
- Any layout fails validation (`src/domain/validate.ts`):
  - **Layout fields:** a non-empty id, and a name of at most 2,000 characters. Crew is a whole number from 1 to 1000. Mission is 1 to 100,000 days. `createdAt` and `updatedAt` are ISO dates.
  - **Habitat:** a rectangle with width and length above 0 and at most 60 m, and clear height above 0 and at most 20 m.
  - **Exit:** exactly one, with an id and a width above 0 and at most 10 m. The whole opening (centre ± width/2) must lie on one wall: x = 0 or the habitat width, or y = 0 or the habitat length. Files with zero or several exits are rejected because the editor edits one.
  - **Zones:** at most 200, with unique ids and one of the seven types. Width and length are above 0 and at most 100 m, x/y are within ±1000 m, and the name and notes are at most 2,000 characters. `door` is optional; if present, `side` is north, south, east or west and `offset` (door centre along that side, in metres) is 0–100. Files from before doors existed simply have no `door` and still import. Zones may also carry `"locked": true` (optimizer must not touch them).
  - **Daily trips (optional):** `dailyTrips` is a list of `{ "a", "b", "perCrewPerDay" }`, with two different zone types, each pair at most once, and 0–50 trips. These are user-configurable assumptions used only by the optimizer.

The error message names the first invalid layout and up to three problems. The same validation runs when saved layouts are loaded from browser storage.

## Duplicates: nothing is ever overwritten

Import only **adds** layouts. It never changes or replaces a saved one.

| Situation | Result |
|---|---|
| Same `id` and identical content as a saved layout | Skipped, reported as "already saved". |
| Same `id`, different content | Imported with a **new id**; the saved layout is untouched. |
| Name already used | Renamed to `Name (imported)`, then `Name (imported 2)`, and so on. |

Every skip and rename is listed in the success message.
