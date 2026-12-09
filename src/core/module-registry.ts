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
  /**
   * Interaction actions refused while the module is off (settings design 2.5):
   * `/<command>` for a command, the first two custom-id segments for a
   * component or modal (`sharpen:reserve`). Exact, never a prefix.
   */
  actions: readonly string[];
  /** Web `/api/action` writes refused while the module is off. */
  writes: readonly string[];
};

const SHARPENING_ACTIONS = [
  "/sharpen",
  "/sharpen-setup",
  "/sharpen-panel",
  "/sharpen-stats",
  "/hollows",
  "/hollow-request",
  "/teams",
  ...[
    "stats",
    "upcoming",
    "choose-session",
    "new",
    "view",
    "reserve",
    "change",
    "book",
    "cancel",
    "manage",
    "complete",
    "finish",
    "finish-confirm",
    "finish-back",
    "finish-cancel",
    "close",
    "confirm-close",
    "confirm-hollow",
    "revise-hollow",
    "create",
    "equipment",
    "equipment-select",
    "equipment-leave",
  ].map((action) => `sharpen:${action}`),
  ...[
    "catalog",
    "configure",
    "configure-submit",
    "list",
    "manage",
    "mine",
    "my-request",
    "remaining",
    "remaining-submit",
    "replace",
    "replace-confirm",
    "request",
    "request-submit",
    "requests",
    "review",
    "review-page",
    "ring",
    "toggle",
    "usage",
    "usage-submit",
    "withdraw",
  ].map((action) => `hollows:${action}`),
  "teams:list",
  "teams:new",
  "teams:edit",
  "teams:save",
];
const TEAM_ACTIONS = [
  "/team",
  "/rules",
  "tm:game",
  "tm:alert",
  "tm:rules",
  "tm:offer",
  "tm:me",
  "tm:dm",
];

/** Display order: Team management first, then Sharpening. Lists of modules follow this order. */
export const MODULES: readonly ModuleDescriptor[] = [
  {
    id: "team",
    name: MODULE_NAMES.team,
    default: "on",
    actions: TEAM_ACTIONS,
    writes: [],
  },
  {
    id: "sharpening",
    name: MODULE_NAMES.sharpening,
    default: "on",
    actions: SHARPENING_ACTIONS,
    writes: [
      "schedule",
      "session-edit",
      "cancel-session",
      "complete",
      "usage",
      "inventory",
      "panel",
      "replace-ring",
      "ring-remaining",
      "request-resolve",
    ],
  },
];
/** Core actions that answer whatever is off, so a module can always be turned back on (2.5). */
export const CORE_ACTIONS: readonly string[] = [
  "/sharpen-settings",
  "/profile",
  "/sharpen-profile",
  "/register",
  "sharpen:settings",
  "sharpen:settings-submit",
  "sharpen:activity",
  "profile:view",
  "profile:edit",
  "profile:history",
  "profile:register",
  "profile:reservation",
  "profile:activity",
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

/** An interaction's action: `/<command>`, or a custom id's first two segments. */
export function interactionAction(i: {
  type: number;
  data?: { name?: string; custom_id?: string };
}): string {
  if (i.type === 2 || i.type === 4) return `/${i.data?.name ?? ""}`;
  return (i.data?.custom_id ?? "").split(":").slice(0, 2).join(":");
}

/** The module that is off and owns this action, if any; core actions never have one. */
export function refusingModule(
  source: ModuleSource,
  action: string,
): ModuleId | undefined {
  if (CORE_ACTIONS.includes(action)) return undefined;
  return MODULES.find(
    (module) => module.actions.includes(action) && !moduleOn(source, module.id),
  )?.id;
}
