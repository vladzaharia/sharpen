import { MODULE_NAMES, type ROLE_SLOT_COPY, type SLOT_COPY } from "../copy";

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

/** Display order: Teams, Sharpening, then Ice times. Lists of modules follow this order. */
export const MODULES: readonly ModuleDescriptor[] = [
  { id: "team", name: MODULE_NAMES.team, default: "on" },
  { id: "sharpening", name: MODULE_NAMES.sharpening, default: "on" },
  { id: "stick-puck", name: MODULE_NAMES["stick-puck"], default: "on" },
];

/** A channel slot's id. */
export type SlotId = keyof typeof SLOT_COPY;
/** What a slot's channel must allow the bot: post, post and pin, or start a private thread. */
export type SlotNeeds = "post" | "pin" | "thread";
/** After the fallback slots: a DM, the channel the command ran in, or no post. */
export type SlotEnd = "dm" | "invoked" | "none";

/**
 * A channel slot (settings design 3.1): every place a module posts. A server maps each to one
 * existing channel, and several slots may share one. The bot never creates a channel. A module
 * that is off declares no slots in effect: its stored values are kept, and `resolveChannel`
 * answers none for them.
 */
export type ChannelSlot = {
  id: SlotId;
  /** "core" slots never switch off. */
  module: ModuleId | "core";
  scope: "server" | "team";
  /** A dotted path into the stored settings, or a table column (a team's own channel, the Ice times channels). */
  stored:
    | { settings: string }
    | {
        column:
          | "teams.channel_id"
          | "sp_settings.channel_id"
          | "sp_settings.drop_in_channel_id";
      };
  /** Tried in order by their own stored value only, not by their chains: a Captains thread never lands in the Game posts channel. */
  fallback: readonly SlotId[];
  end: SlotEnd;
  needs: SlotNeeds;
  /** Who may change it, on the web and in Discord; the Ice times save holds it to administrators. */
  editor: "admin" | "manager";
};

export const CHANNEL_SLOTS: readonly ChannelSlot[] = [
  {
    id: "core.announcements",
    module: "core",
    scope: "server",
    stored: { settings: "announcementsChannelId" },
    fallback: [],
    end: "none",
    needs: "post",
    editor: "admin",
  },
  {
    id: "sharpening.sessions",
    module: "sharpening",
    scope: "server",
    stored: { settings: "announcementChannelId" },
    fallback: ["core.announcements"],
    end: "invoked",
    needs: "post",
    editor: "admin",
  },
  {
    id: "sharpening.panel",
    module: "sharpening",
    scope: "server",
    stored: { settings: "sharpening.panelChannelId" },
    fallback: ["sharpening.sessions", "core.announcements"],
    end: "invoked",
    needs: "pin",
    editor: "admin",
  },
  {
    id: "team.channel",
    module: "team",
    scope: "team",
    stored: { column: "teams.channel_id" },
    fallback: ["team.games", "core.announcements"],
    end: "none",
    needs: "post",
    editor: "manager",
  },
  {
    id: "team.games",
    module: "team",
    scope: "server",
    stored: { settings: "team.gamesChannelId" },
    fallback: ["core.announcements"],
    end: "none",
    needs: "post",
    editor: "manager",
  },
  {
    id: "team.captains",
    module: "team",
    scope: "server",
    stored: { settings: "team.captainsChannelId" },
    fallback: ["team.channel"],
    end: "dm",
    needs: "thread",
    editor: "manager",
  },
  {
    id: "team.leagueAlerts",
    module: "team",
    scope: "server",
    stored: { settings: "team.alertsChannelId" },
    fallback: [],
    end: "none",
    needs: "post",
    editor: "manager",
  },
  {
    id: "stick-puck.schedule",
    module: "stick-puck",
    scope: "server",
    stored: { column: "sp_settings.channel_id" },
    fallback: [],
    end: "none",
    needs: "post",
    editor: "admin",
  },
  {
    id: "stick-puck.dropIn",
    module: "stick-puck",
    scope: "server",
    stored: { column: "sp_settings.drop_in_channel_id" },
    fallback: [],
    end: "none",
    needs: "post",
    editor: "admin",
  },
];
export const SLOT_REGISTRY = Object.fromEntries(
  CHANNEL_SLOTS.map((slot) => [slot.id, slot]),
) as Record<SlotId, ChannelSlot>;

export type RoleSlotId = keyof typeof ROLE_SLOT_COPY;
/**
 * A role slot (settings design 3.2, second table): a rank a role grants. A server maps each to
 * existing roles; the bot never creates one. `unset` says what holds while no role is chosen.
 */
export type RoleSlot = {
  id: RoleSlotId;
  module: ModuleId | "core";
  scope: "server" | "team";
  /** A settings key, or the team's linked roles. */
  stored: { settings: string } | { table: "team_roles" };
  /** How many roles it takes; one when absent. */
  many?: number;
  editor: "admin" | "manager";
  unset:
    | "administrators"
    | "sharpeners and administrators"
    | "everyone"
    | "no early booking"
    | "rank overrides"
    | "no members";
};
const role = (
  id: RoleSlotId,
  module: RoleSlot["module"],
  stored: RoleSlot["stored"],
  editor: RoleSlot["editor"],
  unset: RoleSlot["unset"],
  extra: Partial<RoleSlot> = {},
): RoleSlot => ({
  id,
  module,
  scope: "server",
  stored,
  editor,
  unset,
  ...extra,
});
export const ROLE_SLOTS: readonly RoleSlot[] = [
  role(
    "core.managers",
    "core",
    { settings: "managerRoleIds" },
    "admin",
    "administrators",
    { many: 5 },
  ),
  role(
    "sharpening.sharpeners",
    "sharpening",
    { settings: "operatorRoleId" },
    "admin",
    "administrators",
  ),
  role(
    "sharpening.organizers",
    "sharpening",
    { settings: "organizerRoleId" },
    "admin",
    "sharpeners and administrators",
  ),
  role(
    "sharpening.reserve",
    "sharpening",
    { settings: "bookingRoleId" },
    "admin",
    "everyone",
  ),
  role(
    "sharpening.priority",
    "sharpening",
    { settings: "priorityRoleId" },
    "admin",
    "no early booking",
  ),
  role(
    "team.captains",
    "team",
    { settings: "captainRoleId" },
    "manager",
    "rank overrides",
  ),
  role(
    "team.alternates",
    "team",
    { settings: "alternateRoleId" },
    "manager",
    "rank overrides",
  ),
  role("team.role", "team", { table: "team_roles" }, "manager", "no members", {
    scope: "team",
  }),
];
export const ROLE_REGISTRY = Object.fromEntries(
  ROLE_SLOTS.map((slot) => [slot.id, slot]),
) as Record<RoleSlotId, RoleSlot>;

/**
 * Who owns a Workshop entry point (settings design 2.5): a module, refused while it is off;
 * "offers", refused while either module is off; or "core", which always answers so a module
 * can be turned back on. `test/module-gate.test.ts` reads the real dispatch tables and route
 * handlers and fails for any entry point declared nowhere here.
 */
export type Owner = ModuleId | "offers" | "core";
const owned = (owner: Owner, keys: readonly string[]) =>
  Object.fromEntries(keys.map((key) => [key, owner])) as Record<string, Owner>;

/** Interactions: `/<command>`, or a custom id's first two segments (`sharpen:reserve`). Exact, never a prefix. */
const INTERACTIONS: Record<string, Owner> = {
  ...owned("core", [
    // Not a custom id: the purpose string of the sign-in server link signature.
    "sharpen:server-link",
    "/profile",
    "sharpen:settings",
    "sharpen:settings-submit",
    "sharpen:equipment",
    "sharpen:equipment-select",
    "sharpen:equipment-leave",
    "teams:list",
    "teams:new",
    "teams:edit",
    "teams:save",
    "sharpen:activity",
    "profile:view",
    "profile:edit",
    "profile:history",
    "profile:register",
    "profile:reservation",
    "profile:activity",
  ]),
  ...owned("stick-puck", [
    "sp:going",
    "sp:going-day",
    "sp:going-pick",
    "sp:dropin",
    "sp:dropin-day",
    "sp:dropin-pick",
    "sp:dropin-goalie",
  ]),
  ...owned("team", [
    "/team",
    "/rules",
    "tm:game",
    "tm:alert",
    "tm:rules",
    "tm:me",
    "tm:dm",
    "tm:sub",
  ]),
  ...owned("offers", ["tm:offer"]),
  ...owned("sharpening", [
    "/sharpen",
    "/hollows",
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
  ]),
};

/** Web writes by `payload.action`: `/api/action`, `/api/profile-action` and `/api/team/action`'s route checks. */
const WRITES: Record<string, Owner> = {
  ...owned("team", ["player-action"]),
  ...owned("core", [
    "settings",
    "settings-section",
    "module-state",
    "profile-save",
    "profile-preference",
    "sync-members",
  ]),
  ...owned("team", [
    "positions-save",
    "team-save",
    "team-delete",
    "team-rank-set",
    "team-rank-clear",
    "team-suggestions-accept",
    "team-suggestion-dismiss",
    "team-link-roles",
    "team-link-channel",
    "team-link-check",
  ]),
  ...owned("stick-puck", ["ice-pick"]),
  ...owned("sharpening", [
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
    "post-channel",
    "post-repost",
    "equipment-pool",
    "profile-sharpen",
    "profile-complete",
    "profile-hollows",
    "label-create",
    "label-assign",
    "label-revoke",
  ]),
};

/**
 * Workshop calls from the Worker's routes. A module-owned write call refuses inside the
 * Workshop; Team calls answer `teamRefusal` at the route. Sharpening reads stay open (S01c).
 */
const CALLS: Record<string, Owner> = {
  ...owned("core", [
    "access",
    "accessTiers",
    "tours",
    "submitTour",
    "authorized",
    "bootstrap",
    "bootstrapGuildDirectory",
    "ensureBootstrapped",
    "profileModules",
    "dashboard",
    "settingsRead",
    "submitSettings",
    "storedSettings",
    "serverBrand",
    "timeZone",
    "profile",
    "profileDirectory",
    "submitProfile",
    "submit",
    "mutate",
    "handle",
    "handleDm",
    "apps",
    "logoImage",
    "logoState",
    "logoStore",
    "logoCommit",
    "logoRetry",
    "logoUsed",
    // The shared pool keeps syncing while Sharpening is off, so turning it on finds current counts.
    "refreshEquipment",
    // An operator's pause and retry answer whatever the server has switched on.
    "platformSuspend",
    "platformRetry",
    "platformLeave",
    "platformLeaveEnded",
  ]),
  ...owned("team", [
    "teamRefusal",
    "teams",
    "teamLinks",
    "teamUpload",
    "teamLeagueSourceSet",
    "teamLeagueStop",
    "teamSeason",
    "teamRules",
    "teamPlayers",
    "teamPage",
    "teamOverview",
    "teamMe",
    "teamLogos",
    "teamLeague",
    "teamRink",
    "teamRinkSet",
    "teamGamesView",
    "teamGame",
    "teamDiscipline",
    "submitTeam",
    "submitGameday",
    "gamedayToday",
    "gamedayGame",
    "gamedayHome",
    "gamedayPlayers",
    "gamedayDuties",
    "gamedaySubs",
    "player",
    "playerPhone",
    "playerReliability",
    "profileTeams",
    "profileDiscipline",
    "profilePositions",
    "leagueResponse",
  ]),
  ...owned("sharpening", [
    "connectEquipment",
    "equipmentDescriptor",
    "sharpeningSessions",
    "schedulingView",
    "eventRoster",
    "liveRoster",
    "labelInventory",
    "labelDetails",
    "resolveLabel",
  ]),
};

/** Scheduled post kinds; a post row also carries its module, and the alarm publishes only enabled modules' posts. */
const POSTS: Record<string, Owner> = {
  ...owned("sharpening", ["session", "panel"]),
  ...owned("stick-puck", ["sp-week", "di-week"]),
  ...owned("team", [
    "game-card",
    "game-result",
    "league-alert",
    "ca-alert",
    "ca-moved",
    "ca-status",
  ]),
};

/** Every entry point, by kind. */
export const ENTRY_POINTS = {
  interactions: INTERACTIONS,
  writes: WRITES,
  calls: CALLS,
  posts: POSTS,
} as const;
export type EntryKind = keyof typeof ENTRY_POINTS;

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

/** An interaction's action: `/<command>`, or a custom id's first two segments. */
export function interactionAction(i: {
  type: number;
  data?: { name?: string; custom_id?: string };
}): string {
  if (i.type === 2 || i.type === 4) return `/${i.data?.name ?? ""}`;
  return (i.data?.custom_id ?? "").split(":").slice(0, 2).join(":");
}

/**
 * The module that is off and owns this entry point, if any. Core entry points never have one;
 * offers need both modules. An undeclared entry point is refused while any module is off.
 */
export function refusingModule(
  source: ModuleSource,
  key: string,
  kind: EntryKind = "interactions",
): ModuleId | undefined {
  const owner: Owner | undefined = Object.hasOwn(ENTRY_POINTS[kind], key)
    ? ENTRY_POINTS[kind][key]
    : undefined;
  if (owner === "core") return undefined;
  const needs: readonly ModuleId[] =
    owner === undefined || owner === "offers" ? MODULE_IDS : [owner];
  return needs.find((id) => !moduleOn(source, id));
}
