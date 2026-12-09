import { MODULES, type Module, type PostKind } from "../src/core/module";

/** True in the second run of the whole suite (`vitest run --mode broken`), where the stub is registered for every test. */
export const brokenMode =
  (import.meta as { env?: { MODE?: string } }).env?.MODE === "broken";
/** Log events the stub causes by being broken; broken mode expects them without declaration. */
export const STUB_EVENTS = ["module_migration_failed"];

const broken = (what: string) => () => {
  throw new Error(`${what} is broken`);
};
/** Every hook throws. A later package that adds a hook adds it here. */
const brokenKind: PostKind = {
  render: broken("render"),
  phase: broken("phase"),
  edges: broken("edges"),
};
export const teamStub: Module = {
  id: "team",
  migrations: [{ name: "team-0001-broken", run: broken("migration") }],
  enabled: broken("enabled"),
  posts: {
    "team-card": brokenKind,
    // Only the render throws: its phase and edges work.
    "team-render": {
      ...brokenKind,
      phase: () => "open",
      edges: () => [],
    },
  },
};

/** Registers the stub unless it already is; returns the undo. */
export function registerTeamStub() {
  if (MODULES.includes(teamStub)) return () => {};
  MODULES.push(teamStub);
  return () => {
    MODULES.splice(MODULES.indexOf(teamStub), 1);
  };
}
