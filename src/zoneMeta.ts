import type { ZoneType } from "./domain/types";

// Colour + short code so zone type is never conveyed by colour alone.
export const ZONE_META: Record<ZoneType, { label: string; code: string; color: string; size: [number, number] }> = {
  sleep: { label: "Sleep", code: "SLP", color: "#5b7cfa", size: [3, 3] },
  exercise: { label: "Exercise", code: "EXR", color: "#f08a3c", size: [3, 2.5] },
  hygiene: { label: "Hygiene", code: "HYG", color: "#2fb3bd", size: [2, 2] },
  food: { label: "Food", code: "FOD", color: "#d9b13b", size: [3, 2.5] },
  work: { label: "Work", code: "WRK", color: "#9a7cf0", size: [3, 2] },
  medical: { label: "Medical", code: "MED", color: "#e06aa8", size: [2, 2] },
  storage: { label: "Storage", code: "STO", color: "#7f93aa", size: [2, 2] },
};
