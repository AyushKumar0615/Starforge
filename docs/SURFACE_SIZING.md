# Surface power and heat sizing (Moon, Mars)

User-approved fix (12 Dec 2026). Before, every environment used the orbit rules: array = 3 × nominal load,
storage = hours of nominal load, cooling ≥ 6 kW. With healthy equipment the demo habitat then overheated in the
14-day lunar day (≈ 6.8 kW of heat against 6 kW of cooling, reaching ~70 °C) and ran out of battery on Mars within a
day (mean generation 3 kW against a 6.8 kW load).

For `lunar` and `mars` (`SURFACE_SIZED` in src/sim/lifeSupport.ts):

| Item | Rule |
|---|---|
| Design load | nominal electrical load + (equipment + crew heat) ÷ cooling COP |
| Array peak | design load × margin ÷ (mean sunlight over a Sun cycle × atmosphere factor) |
| Storage | design load × storageHours (longest night + 25 %) |
| Heat removal | max(old capacity, margin × (equipment + crew heat + hull gain at the hottest outside temperature)) |

Margin `LS.surfaceSizingMargin` = 1.25 (team value, in the assumption registry as `ls.surfaceMargin` and sampled by
the Monte Carlo panel, range 1–1.5). Orbit and Earth keep the old rules.

Demo habitat (4 crew): design load 7.15 kW; Moon array 20 kW peak, 3.2 MWh storage, 8.5 kW cooling;
Mars array 46.5 kW peak (dim, short sol), 172 kWh, 7.1 kW cooling. Healthy runs stay at 22–24 °C with the
battery above 28 % (Moon) / 50 % (Mars) for 60 days.

Not modelled: Mars dust storms (weeks of low sunlight), lunar polar sites with near-continuous sun, array mass.
