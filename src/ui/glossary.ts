import { ASSUMPTIONS } from "../domain/assumptions";

// Definitions of technical terms used in the interface. Values come from the project assumptions, so
// the text stays correct if a threshold is changed in src/domain/assumptions.ts.
const A = ASSUMPTIONS;
export const GLOSSARY = {
  keepClear: { label: "Exit keep-clear", text: `The ${A.exitClearanceDepth} m deep area in front of each exit that must stay free of rooms (prototype assumption).` },
  egress: { label: "Egress route", text: `The shortest walkable path from a room's door to an exit, found on a ${A.gridStep} m grid for a crew member modelled as a ${A.minPassageWidth} m square.` },
  bottleneck: { label: "Bottleneck", text: `A point on an egress route where the clear width is below ${A.minPassageWidth} m.` },
  groupEstimate: { label: "Group estimate", text: `Indicative evacuation time: ${A.responseTime} s response, the longest walk at ${A.walkingSpeed} m/s, plus ${A.exitHeadway} s per additional person at the exit. Target ${A.evacuationTarget} s. Not a crowd simulation.` },
  pressureGroup: { label: "Pressure group", text: "Compartments joined by open boundaries or ventilation ducts that carry air in the pressure model. Closed, isolated and leaking boundaries separate groups." },
  feasible: { label: "Feasible", text: "A candidate design that passes every hard constraint. Infeasible candidates are never recommended." },
  pareto: { label: "Pareto frontier", text: "Feasible candidates that no other candidate beats on every selected objective at once. Each represents a different trade-off." },
  readiness: { label: "Readiness", text: "NOT READY when critical evidence exists, READY WITH WARNINGS when only warnings exist, READY after a completed audit with neither. No percentage is computed." },
} as const;
export type GlossaryTerm = keyof typeof GLOSSARY;
