import { MODULES, type Module, type PostKind } from "../src/core/module";

const mode = (import.meta as { env?: { MODE?: string } }).env?.MODE;
/** True in the fault-isolation run (`vitest run --mode broken`). */
export const brokenMode = mode === "broken";
/** True when scripts/discord-preview.mjs photographs the scenes (`--mode preview`). */
export const previewMode = mode === "preview";
/** Log events the stub causes by being broken; broken mode expects them without declaration. */
export const STUB_EVENTS = [
  "module_migration_failed",
  "module_enabled_failed",
  "module_tick_failed",
  "module_wake_failed",
  "module_route_failed",
  "module_league_failed",
  "module_profile_failed",
];

const broken = (what: string) => () => {
  throw new Error(`${what} is broken`);
};
/** Every hook throws. A later package that adds a hook adds it here. */
const brokenKind: PostKind = {
  ring: broken("ring"),
  startsAt: broken("startsAt"),
  render: broken("render"),
  phase: broken("phase"),
  edges: broken("edges"),
  mentions: broken("mentions"),
  repost: broken("repost"),
};
/** Set true to let the stub's enabled() answer, so its post hooks are reached. */
export const stubState = { enabled: false };
export const teamStub: Module = {
  id: "team",
  migrations: [{ name: "team-0001-broken", run: broken("migration") }],
  enabled: () => {
    if (stubState.enabled) return true;
    throw new Error("enabled is broken");
  },
  owns: broken("owns"),
  route: broken("route"),
  wake: broken("wake"),
  tick: broken("tick"),
  noticeReady: broken("noticeReady"),
  league: broken("league"),
  profileSection: broken("profileSection"),
  posts: {
    "team-card": brokenKind,
    "game-card": brokenKind,
    "league-alert": brokenKind,
    "ca-status": brokenKind,
    "ca-alert": brokenKind,
    // Only the render throws: its phase and edges work.
    "team-render": {
      ...brokenKind,
      phase: () => "open",
      edges: () => [],
    },
  },
};

/** The same for Stick and Puck: every hook throws. */
export const stickPuckStub: Module = {
  id: "stick-puck",
  migrations: [{ name: "sp-0001-broken", run: broken("migration") }],
  enabled: () => {
    if (stubState.enabled) return true;
    throw new Error("enabled is broken");
  },
  owns: broken("owns"),
  route: broken("route"),
  wake: broken("wake"),
  tick: broken("tick"),
  posts: { "sp-week": brokenKind },
};

/** Puts the stub in the team module's place unless it already is; returns the undo. */
export function registerTeamStub() {
  if (MODULES.includes(teamStub)) return () => {};
  const at = MODULES.findIndex((module) => module.id === "team");
  const [real] = at === -1 ? [] : MODULES.splice(at, 1, teamStub);
  if (!real) MODULES.push(teamStub);
  return () => {
    const index = MODULES.indexOf(teamStub);
    if (real) MODULES.splice(index, 1, real);
    else MODULES.splice(index, 1);
  };
}

/** Puts the stub in the Stick and Puck module's place unless it already is; returns the undo. */
export function registerStickPuckStub() {
  const undo = MODULES.includes(stickPuckStub)
    ? undefined
    : swapModule(stickPuckStub);
  return () => undo?.();
}

/** Both stubs; returns the undo. */
export function registerStubs() {
  const undo = [registerTeamStub(), registerStickPuckStub()];
  return () => {
    for (const run of undo.reverse()) run();
  };
}

/** Runs a file's tests on the given module in either mode, in the place of the one with its id; returns the undo. */
export function swapModule(module: Module) {
  const at = MODULES.findIndex((m) => m.id === module.id);
  const [previous] = at === -1 ? [] : MODULES.splice(at, 1, module);
  if (!previous) MODULES.push(module);
  return () => {
    const index = MODULES.indexOf(module);
    if (previous) MODULES.splice(index, 1, previous);
    else MODULES.splice(index, 1);
  };
}
export const useTeamModule = swapModule;
