import { administrator } from "./staff-fixture.mjs";

/** The summary and history are independent reads. Keep fixture grants aligned
 * with the current profile, even when a switch changes during the check. */
export function officeRead(
  params,
  dashboard,
  enabled = dashboard.enabledModules,
  viewer = administrator,
) {
  const { manager, operator } = viewer;
  if (params.get("sync") === "1") return manager ? [] : undefined;
  if (params.get("home") !== "1") return;
  const teams = manager && enabled.includes("team");
  const ice = viewer.administrator && enabled.includes("stick-puck");
  const work = operator && enabled.includes("sharpening");
  if (!manager && !work) return;
  return {
    timeZone: dashboard.settings.timeZone ?? "America/Los_Angeles",
    ...(manager && {
      server: {
        modulesOn: enabled.length,
        unavailable: [],
        roles: 4,
        channels: 3,
        ...(teams && { teams: { count: 3, held: 2 } }),
        ...(ice && { ice: { rinks: null } }),
      },
    }),
    ...((teams || work) && { registered: 9 }),
    ...(work && {
      sharpening: {
        completed: dashboard.stats.completed,
        served: dashboard.people.filter((person) => person.completed > 0)
          .length,
        requests: dashboard.requests.length,
        lowRings: dashboard.stats.lowRings,
        failedPanels: 1,
      },
    }),
  };
}
