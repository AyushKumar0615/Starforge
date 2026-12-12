# M27a Radiation shielding and storm shelter

Safety tab → **Radiation shielding** (collapsed by default).

## What it reports
**Areal density** (g/cm² of material between a room and open space), never dose. Dose needs a particle-transport
model (HZETRN / OLTARIS) and a spectrum (GCR or a solar particle event). NASA-STD-3001 Volume 1 exposure
limits are not checked. Requirement "Rev F 6.8" stays *not modelled* in the Evidence panel.

Per room:
- **Overhead** = Mars atmosphere (Mars only) + hull + decks above.
- **Side** = hull (+ one partition when the room does not touch the hull).
- **Below** = solid ground on the Moon/Mars ground floor; in orbit hull + decks below.
- **Weakest path** = the smallest of these. A shelter must reach the target on its weakest path.

## Options
| Option | Adds | Mass |
|---|---|---|
| Hull only | nothing | 0 |
| Water wall around the best room | `cm × 1 g/cm³` on walls and ceiling | walls + ceiling area × cm × 10 kg (launched, or stored mission water) |
| Regolith cover (Moon/Mars) | `m × 100 × 1.5 g/cm²` over top-floor rooms, berm beside ground-floor rooms | shell of that thickness around each module × 1.5 t/m³ (local soil) |

A shelter passes when it meets the target and gives at least 2.5 m³ per crew member.

## Storm drill (estimate)
Sleep room → nearest shelter room: 1.3 × straight line, climbs count double, at the app walking speed,
plus the 30 s crew response time. Compared with the warning time (team value 30 min).

## Values
| Value | Number | Kind |
|---|---|---|
| Hull | 10 g/cm² | team assumption |
| Deck above | 3 g/cm² | team assumption |
| Partition | 1 g/cm² | team assumption |
| Regolith density | 1.5 g/cm³ | published (Lunar Sourcebook, Carrier et al. 1991) |
| Water | 1 g/cm³ | physics |
| Mars atmosphere overhead | ~20 g/cm² | published (Hassler et al. 2014, MSL RAD at Gale) |
| Shelter target | 20 g/cm² | team assumption (not a NASA limit) |
| Shelter volume | 2.5 m³/crew | team assumption |
| Warning time | 30 min | team assumption |

Hull, regolith, Mars atmosphere and shelter target are in the M24 assumption registry.

## Code
`src/shielding/shielding.ts` (pure), `src/shielding/shielding.test.ts`, `src/components/ShieldingPanel.tsx`.
