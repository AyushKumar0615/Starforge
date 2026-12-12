# ORBITAL design system

Experience 2.0, Phase 2. This defines how the interface looks and which building blocks features use.
It changes no behaviour. Checked by `src/ui/designSystem.test.tsx`.

## 1. Stylesheet layers

`src/styles.css` only imports the layers, in cascade order:

| Layer | File | Contains |
| --- | --- | --- |
| Tokens | `styles/tokens.css` | Every colour, type size, weight, space, radius, shadow, duration and z-index |
| Base | `styles/base.css` | Reset, body type, headings, focus ring, scrollbars, `sr-only` |
| Controls | `styles/controls.css` | Buttons, disclosure sections, form fields, toggles, tabs |
| Components | `styles/components.css` | Tables, dialogs, status pills, keyboard hints, empty states, glossary tooltips, toolbar, panel header, sidebar navigation |
| Shell | `styles/shell.css` | Top bar, workspace navigation, File menu |
| Workspaces | `styles/workspaces.css` | Feature panels: designer, validation, optimizer, 3D, safety, life support, missions, Mission Control, Design Intelligence |
| Responsive | `styles/responsive.css` | Breakpoints (loaded last), sidebar rail/drawer, reduced motion |

**Rules (enforced by tests):**
- Colours appear only in `tokens.css`. The two exceptions are `#fff` and the door highlight `#e9f6ff`.
- Font sizes use the type-scale tokens. The exceptions are the logo glyph and one icon size.

## 2. Tokens

| Group | Tokens | Use |
| --- | --- | --- |
| Surfaces | `--bg`, `--surface`, `--surface-2`, `--surface-3`, `--overlay` | Page, panels, raised controls, hover; `--overlay` for panels floating over the canvas or 3D view |
| Lines | `--line`, `--line-strong`, `--line-hover` | Dividers, control borders, hovered borders |
| Text | `--text`, `--text-2`, `--muted`, `--faint`, `--on-accent` | Primary, secondary body, labels, disabled or tertiary, text on coloured fills |
| Meaning | `--accent` (+`-bg`, `-hover`, `-text`, `-line`), `--safe`, `--caution`, `--unsafe` (+`-bg`) | Blue = interactive or selected; green = passed; amber = warning; red = critical. Colour never carries meaning alone: a label or icon always states it too |
| Plan canvas | `--canvas-floor`, `--canvas-grid`, `--canvas-grid-major` | 2D plan backgrounds |
| Type | `--font`, `--mono`; `--fs-2xs` 10, `--fs-xs` 11, `--fs-sm` 12, `--fs-md` 13, `--fs-lg` 15, `--fs-xl` 20 px; `--fw-regular`, `--fw-medium`, `--fw-bold` | Numbers in tables and readings use `--mono` or tabular figures |
| Spacing | `--sp-1` 4 to `--sp-5` 24 px | 4 px grid |
| Shape | `--radius-sm` 4, `--radius` 6, `--radius-lg` 10 px | Small chips, controls, panels and dialogs |
| Elevation | `--shadow-1`, `--shadow-2` | Menus and tooltips; dialogs |
| Layout | `--control-h` 30, `--control-h-sm` 24, `--topbar-h` 52, `--sidebar-w` 220, `--sidebar-rail-w` 56 px | |
| Motion | `--ease`, `--dur` (140 ms) | Disabled under `prefers-reduced-motion` |
| Layering | `--z-overlay` 10, `--z-shell` 20, `--z-menu` 30, `--z-dialog` 40, `--z-tooltip` 50 | |

**Phase 2 normalisation.** About 45 one-off colours, 13 font sizes and 10 radii were mapped onto the
nearest token. A few hues therefore shifted slightly:
- the console's ambers, greens and reds now use the semantic `--caution`, `--safe` and `--unsafe`;
- the purple outline of the drill overlay now uses `--line-strong`.

## 3. Components

React primitives live in `src/ui/`; the CSS lives in `components.css`.

| Component | Where | Behaviour |
| --- | --- | --- |
| `useModalDialog(open)` | `ui/useModalDialog.ts` | Native `<dialog>` with `showModal()`: focus trap, Esc closes, inert background, focus returns to the opener. Used by Layouts and Floors |
| `DialogHeader` | `ui/primitives.tsx` | Title (the dialog's accessible name) and a labelled close button |
| `TableWrap` | `ui/primitives.tsx` | Wide tables scroll inside their panel instead of widening the page; optional labelled, focusable region |
| `.table` and existing table classes | `components.css` | One style: muted sticky header, 1 px row lines, tabular numbers, hover row; `.num` right-aligns numbers |
| `StatusPill tone=ok\|warn\|critical\|info\|neutral` | `ui/primitives.tsx` | Status text with a tone dot. Used for the save state |
| `Term term=…` | `ui/primitives.tsx`, `ui/glossary.ts` | Dotted-underlined technical term. Its definition shows on hover and focus and is linked with `aria-describedby`. Definitions quote `ASSUMPTIONS`, so they follow threshold changes |
| `EmptyState` | `ui/primitives.tsx` | Says what is missing, why, and the next action. Used in the room inspector |
| `Kbd` | `ui/primitives.tsx` | Keyboard key hint, for the command palette and shortcut help |
| `.toolbar`, `.toolbar-group`, `.panel-head` | `components.css` | Toolbars above the canvas or 3D view; panel titles with actions |
| `.sidebar`, `.nav-group`, `.nav-item` (`shell/Sidebar.tsx`) | `components.css`, `responsive.css` | Grouped workspace navigation: full width at ≥1360 px, icon rail below (attention dots stay visible), drawer below 768 px (focus moves in, Esc or the backdrop closes it) |
| `.workflow` (`shell/WorkflowBar.tsx`) | `shell.css` | Nine-stage indicator; numbered dot, ✓ done, ! needs attention, ring = next. Below 1700 px only the next and attention stages keep labels; below 1220 px only the next |
| `.palette` (`shell/CommandPalette.tsx`) | `shell.css` | Modal combobox and listbox; grouped results; disabled commands show their reason |
| `.facts` | `components.css` | Label/value list for engine facts (inspector, mission brief) |
| `.link-row` | `components.css` | Full-width button row that selects or locates something (inspector lists) |
| Existing: `.btn` variants, `.field`, `.tabs`, `.disclosure`, `.seg`, `.kpis`, `.menu` | `controls.css`, `shell.css`, `workspaces.css` | Unchanged API |

**Glossary terms:** exit keep-clear, egress route, bottleneck, group estimate, pressure group, feasible,
Pareto frontier, readiness. Each definition was written against the implementation. "Pressure group",
for example, follows `sim/pressureSafety.ts`: groups join only through open boundaries or ducts
carrying air.

## 4. Responsive foundations

| Width | Behaviour |
| --- | --- |
| ≥ 1360 | Full layout |
| ≤ 1360 / 1220 | Narrower side columns |
| ≤ 1359 | Sidebar becomes an icon rail |
| ≤ 1100 | Workspaces stack in one column; `minmax(0, 1fr)` so content never widens the page |
| ≤ 900 | Workspace navigation wraps to its own scrolling row |
| ≤ 767 | Sidebar becomes a full-height drawer |
| ≤ 600 | Short labels, two-column KPIs, full-width dialogs |
