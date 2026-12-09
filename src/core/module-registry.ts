import { MODULE_NAMES } from "../copy";

/**
 * The modules a server can switch, as pure data shared by the Worker and the
 * web app (settings design 2.1). No Worker imports here. `moduleOn` is the one
 * way any code learns whether a module is on; `scripts/check-module-reads.mjs`
 * keeps it that way.
 */
export type ModuleId = "sharpening" | "team";

export type ModuleDescriptor = {
  id: ModuleId;
  name: (typeof MODULE_NAMES)[ModuleId];
  default: "on" | "off";
};

/** Display order: Team management first, then Sharpening. Lists of modules follow this order. */
export const MODULES: readonly ModuleDescriptor[] = [
  { id: "team", name: MODULE_NAMES.team, default: "on" },
  { id: "sharpening", name: MODULE_NAMES.sharpening, default: "on" },
];
export const MODULE_REGISTRY = Object.fromEntries(
  MODULES.map((module) => [module.id, module]),
) as Record<ModuleId, ModuleDescriptor>;
export const MODULE_IDS: readonly ModuleId[] = MODULES.map(({ id }) => id);

/** One stored switch: who turned it on or off, and when (epoch ms). */
export type ModuleSwitch = { on: boolean; at: number; by: string };
/** kv `modules`. A module without an entry has its descriptor's default. */
export type ModuleStates = Partial<Record<ModuleId, ModuleSwitch>>;
/** Anything carrying the `modules` map: the kv read, an API payload, a test seed. */
export type ModuleSource = { modules?: ModuleStates | null } | null | undefined;

export const MODULES_KEY = "modules";

export const isModuleId = (value: unknown): value is ModuleId =>
  typeof value === "string" && Object.hasOwn(MODULE_REGISTRY, value);

/** Whether a module is on. The stored `team.state` of older Workers is never read. */
export function moduleOn(source: ModuleSource, id: ModuleId): boolean {
  return source?.modules?.[id]?.on ?? MODULE_REGISTRY[id].default === "on";
}

/** The Worker's source: kv `modules` of a server's Workshop. */
export const modulesOf = (storage: {
  kv: { get<T>(key: string): T | undefined };
}): { modules: ModuleStates } => ({
  modules: storage.kv.get<ModuleStates>(MODULES_KEY) ?? {},
});
