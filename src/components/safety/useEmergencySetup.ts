import { useState } from "react";
import { roomDoors } from "../../domain/egress";
import { allZones } from "../../domain/building";
import { emergencyExit } from "../../domain/envelope";
import { modulesOf, moduleScenario } from "../../domain/modules";
import type { Emergency, SafetyEvent } from "../../safety/resilience";
import type { HabitatScenario } from "../../domain/types";

/**
 * The emergency being studied: condition, target module, rooms, doors, passage and exit. Shared by the
 * emergency comparison and the timed drill, so both always describe the same event.
 */
export function useEmergencySetup(project: HabitatScenario, moduleId: string, selectedId: string | null) {
  const [kind, setKind] = useState<SafetyEvent>("primary");
  const [targetModule, setTargetModule] = useState("");
  const [zoneIds, setZoneIds] = useState<string[]>([]);
  const [doorIds, setDoorIds] = useState<string[]>([]);
  const [passage, setPassage] = useState("");
  const [exit, setExit] = useState("");
  const modules = modulesOf(project);
  const focus = modules.find((m) => m.id === targetModule) ?? modules.find((m) => m.id === moduleId) ?? modules[0];
  const zones = allZones(moduleScenario(project, focus));
  const selectedZones = zoneIds.filter((id) => zones.some((z) => z.id === id));
  const targetedRooms = selectedZones.length ? selectedZones : [zones.find((z) => z.id === selectedId)?.id ?? zones[0]?.id].filter(Boolean);
  const doors = zones.flatMap((zone) => {
    const openings = roomDoors(zone);
    return (openings.length ? openings : [null]).map((door, index) => ({
      id: JSON.stringify([zone.id, index]), zoneId: zone.id, index, label: `${zone.name} · ${door?.side ?? "assumed opening"}${openings.length > 1 ? ` · door ${index + 1}` : ""}`,
    }));
  });
  const selectedDoors = doors.filter((d) => doorIds.includes(d.id));
  const targetedDoors = selectedDoors.length ? selectedDoors : doors.slice(0, 1);
  const connections = project.moduleConnections ?? [];
  const passageId = connections.some((c) => c.id === passage) ? passage : connections[0]?.id ?? "";
  const exits = focus.exits.filter(emergencyExit);
  const exitId = exit === "*" || exits.some((e) => e.id === exit) ? exit : exits[0]?.id ?? "";
  const disabled = (kind === "doors" && !targetedDoors.length) || (kind === "fire" && !targetedRooms.length) || (kind === "passage" && !passageId) || (kind === "primary" && !exits.length) || (kind === "exit" && !exitId);
  const event: Emergency = { kind, moduleId: focus.id, zoneIds: kind === "fire" ? targetedRooms.slice(0, 1) : [],
    doors: kind === "doors" ? targetedDoors : undefined, passageId, exitId };
  const chooseModule = (id: string) => { setTargetModule(id); setZoneIds([]); setDoorIds([]); setExit(""); };
  return { kind, setKind, modules, focus, zones, targetedRooms, setZoneIds, doors, targetedDoors, setDoorIds, connections, passageId, setPassage, exits, exitId, setExit, disabled, event, chooseModule };
}
