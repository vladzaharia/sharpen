import type { StaffGrants } from "./access";
import { type EnabledModules, moduleOn } from "./module-registry";

/** Dashboard destinations shared by Home and its links. Only available modules
 * belong here. A saved switch can remain on during a module failure. */
export function officeAccess(viewer: StaffGrants & EnabledModules) {
  const { manager, operator, administrator, scheduler } = viewer;
  const teams = manager && moduleOn(viewer, "team");
  const sharpening = operator && moduleOn(viewer, "sharpening");
  return {
    home: manager || sharpening,
    server: manager,
    people: teams || sharpening,
    teams,
    sharpening,
    sessions: (operator || scheduler) && moduleOn(viewer, "sharpening"),
    ice: administrator && moduleOn(viewer, "stick-puck"),
  };
}

/** What the office's home lists under Needs attention, and how many of each. */
export function officeAttention(data: {
  server?: { unavailable: readonly unknown[]; teams?: { held?: number } };
  sharpening?: {
    requests: number;
    failedPanels: number;
    lowRings: number | null;
  };
}) {
  return {
    unavailable: data.server?.unavailable.length ?? 0,
    held: data.server?.teams?.held ?? 0,
    requests: data.sharpening?.requests ?? 0,
    failedPanels: data.sharpening?.failedPanels ?? 0,
    lowRings: data.sharpening?.lowRings ?? 0,
  };
}
