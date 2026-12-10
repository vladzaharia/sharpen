import { MODULE_NAMES } from "../copy";

/**
 * The modules a server can switch, as pure data shared by the Worker and the
 * web app (settings design 2.1). No Worker imports here. `moduleOn` is the one
 * way any code learns whether a module is on; `scripts/check-module-reads.mjs`
 * keeps it that way.
 */
export type ModuleId = "sharpening" | "team" | "stick-puck";

export type ModuleDescriptor = {
  id: ModuleId;
  name: (typeof MODULE_NAMES)[ModuleId];
  default: "on" | "off";
};

/** Display order: Team management, Sharpening, then Stick and Puck. Lists of modules follow this order. */
export const MODULES: readonly ModuleDescriptor[] = [
  { id: "team", name: MODULE_NAMES.team, default: "on" },
  { id: "sharpening", name: MODULE_NAMES.sharpening, default: "on" },
  { id: "stick-puck", name: MODULE_NAMES["stick-puck"], default: "on" },
];
export const MODULE_REGISTRY = Object.fromEntries(
  MODULES.map((module) => [module.id, module]),
) as Record<ModuleId, ModuleDescriptor>;
export const MODULE_IDS: readonly ModuleId[] = MODULES.map(({ id }) => id);

/** One stored switch: who turned it on or off, and when (epoch ms). */
type ModuleSwitch = { on: boolean; at: number; by: string };
type ModuleStates = Partial<Record<ModuleId, ModuleSwitch>>;
const STATES = Symbol("module states");
const KEY = "modules";
/**
 * What the Worker reads from kv. Only this file can open it, so no other code
 * can read `modules.<id>.on`; ask `moduleOn` or `enabledModules`.
 */
export type StoredModules = { readonly [STATES]: ModuleStates };
/** What the client gets: the ids of the modules that are on. */
export type EnabledModules = { enabledModules: readonly ModuleId[] };
/** Anything `moduleOn` can answer from: the kv read, an API payload, a test seed. */
export type ModuleSource = StoredModules | EnabledModules | null | undefined;

export const isModuleId = (value: unknown): value is ModuleId =>
  typeof value === "string" && Object.hasOwn(MODULE_REGISTRY, value);

/** Whether a module is on. The stored `team.state` of older Workers is never read. */
export function moduleOn(source: ModuleSource, id: ModuleId): boolean {
  if (!source) return MODULE_REGISTRY[id].default === "on";
  if ("enabledModules" in source) return source.enabledModules.includes(id);
  return source[STATES][id]?.on ?? MODULE_REGISTRY[id].default === "on";
}

/** The ids that are on, in display order: what the dashboard sends the client. */
export const enabledModules = (source: ModuleSource): ModuleId[] =>
  MODULE_IDS.filter((id) => moduleOn(source, id));

type Kv = {
  kv: {
    get<T>(key: string): T | undefined;
    put<T>(key: string, value: T): void;
  };
};

/** The Worker's source: kv `modules` of a server's Workshop. */
export const modulesOf = (storage: Kv): StoredModules => ({
  [STATES]: storage.kv.get<ModuleStates>(KEY) ?? {},
});

/** Record a switch: who changed it and when. */
export function setModule(
  storage: Kv,
  id: ModuleId,
  on: boolean,
  by: string,
  at: number,
): void {
  storage.kv.put<ModuleStates>(KEY, {
    ...storage.kv.get<ModuleStates>(KEY),
    [id]: { on, at, by },
  });
}

/** Offers need both modules on (settings design 2.1); the Worker and the web ask here. */
export const offersEnabled = (source: ModuleSource) =>
  moduleOn(source, "team") && moduleOn(source, "sharpening");
