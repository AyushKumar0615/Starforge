import { modulesOf, moduleScenario } from "../domain/modules";
import { storeyVolumes } from "../domain/volume";
import type { HabitatScenario } from "../domain/types";

const n = (value: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 }).format(value);

export function VolumeBreakdown({ scenario, moduleId }: { scenario: HabitatScenario; moduleId: string }) {
  const rows = modulesOf(scenario).flatMap((module) => storeyVolumes(moduleScenario(scenario, module)).map((volume) => ({ module, ...volume })));
  const gross = rows.reduce((total, row) => total + row.gross, 0);
  const occupied = rows.reduce((total, row) => total + row.occupied, 0);
  const excluded = rows.reduce((total, row) => total + (row.module.isolated ? row.gross : row.excluded), 0);
  const accessible = Math.max(0, gross - excluded);
  const selected = rows.filter((row) => row.module.id === moduleId);
  const moduleGross = selected.reduce((total, row) => total + row.gross, 0);
  const moduleAccessible = selected.reduce((total, row) => total + (row.module.isolated ? 0 : row.accessible), 0);
  return <section>
    <h2>Volume breakdown</h2>
    <dl className="metrics">
      <dt>Gross internal / pressurized</dt><dd>{n(gross)} m³</dd>
      <dt>Allocated to zones</dt><dd>{n(occupied)} m³</dd>
      <dt>Excluded from normal crew use</dt><dd>{n(excluded)} m³</dd>
      <dt>Usable crew-accessible</dt><dd>{n(accessible)} m³</dd>
      <dt>Per crew member ({scenario.crewSize} crew)</dt><dd>{n(accessible / scenario.crewSize)} m³</dd>
    </dl>
    <p className="hint">Uses internal clear dimensions. Exclusions include marked compartments and isolated modules. Connecting passages are outside the module volume ledger.</p>
    {scenario.modules?.length ? <p className="hint"><b>{selected[0]?.module.name}</b> · {n(moduleGross)} m³ gross · {n(moduleAccessible)} m³ crew-accessible · {n(moduleAccessible / scenario.crewSize)} m³ per scenario crew member</p> : null}
    {selected.map(({ floor, habitat, area, gross, occupied, excluded, module }) => {
      const unavailable = module.isolated ? gross : excluded;
      return <details key={floor.id}>
        <summary>{floor.name} · {n(gross)} m³</summary>
        <p>{habitat.shape === "cylinder"
          ? `Cylinder · π × (${n(habitat.width / 2)} m)² × ${n(habitat.clearHeight)} m`
          : `Rectangle · ${n(habitat.width)} m × ${n(habitat.length)} m × ${n(habitat.clearHeight)} m`}</p>
        <p>{n(area)} m² floor · {n(occupied)} m³ allocated · {n(unavailable)} m³ excluded · {n(gross - unavailable)} m³ accessible</p>
      </details>;
    })}
  </section>;
}
