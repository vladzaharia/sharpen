import { sha256Hex } from "../sha256";

export function deviceKey(...parts: unknown[]) {
  return sha256Hex(new TextEncoder().encode(JSON.stringify(parts))).slice(
    0,
    32,
  );
}
export const ruleKey = (entry: {
  key: string;
  rule_set_id: string;
  title: string;
  url: string;
}) => deviceKey(entry.rule_set_id, entry.key, entry.title, entry.url);
export const deviceScope = (guild: string, actorId: string) =>
  deviceKey("hockey", guild, actorId);

/** Only these fields may cross the device bridge. All instants here are epoch milliseconds. */
export type DeviceApp = "player" | "gameday";
/** The same endpoint serves foreground GETs and read-only background POSTs. */
export function deviceAppAt(path: string): DeviceApp | null {
  if (path === "/api/player/device") return "player";
  if (path === "/api/gameday/device") return "gameday";
  return null;
}
export type PlanKind =
  | "game"
  | "practice"
  | "event"
  | "ice"
  | "sharpening"
  | "busy";
/** The same window applies even if the captain has no personal return trip. */
export const TEAM_WRAP_MS = 60 * 60_000;
export type TeamTask = "bench" | "attendance" | "mvp" | "complete";
export type Roll = {
  expected: number;
  arrived: number;
  goalies: number;
  /** Eligible goalies with an actual Here or Late attendance mark. */
  goaliesHere?: number;
  missing: number;
  active: boolean;
  short?: number;
};

export type Plan = {
  id: string;
  kind: PlanKind;
  title: string;
  place: string;
  start: number;
  end: number;
  zone: string;
  path: string;
  confirmed: boolean;
  cancelled: boolean;
  include: boolean;
  team?: string;
  teamId?: string;
  opponent?: string;
  /** Rally only. This member is a Captain or Alternate for this game’s team. */
  captain?: boolean;
  teamTask?: TeamTask;
  /** An actual final may precede the scheduled end. Keep trip times intact. */
  final?: boolean;
  leave?: number;
  arrive?: number;
  dress?: number;
  headHome?: number;
  back?: number;
  pack?: number;
  jersey?: string;
  spot?: string;
  room?: string;
  duties?: string[];
  dutyIds?: string[];
  reply?: string;
  /** One row per published line. No drafts, notes or contact details. */
  bench?: string[];
  published?: number;
  roll?: Roll;
};
/** Private, read-only shortcuts to this member's training on each team.
 * The route takes id. The widget uses teamId to match its team selection. */
export type Training = {
  teamId: string;
  id: string;
  team: string;
  tier: "training" | "hone" | "plus";
  ice?: {
    minutes: number;
    people: number;
    goalie: boolean;
    drills: string[];
    durations?: number[];
    pace?: "No shots" | "Low shots" | "Slow feeds";
  };
  favorite?: { drill: number; title: string; minutes: number };
  away?: {
    title: string;
    move: string;
    reps: string;
    set: number;
    sets: number;
    done: number;
    total: number;
    equipment?: string;
    next?: string;
  };
};
export type Snapshot = {
  guild: string;
  scope: string;
  at: number;
  expires: number;
  from: number;
  to: number;
  plans: Plan[];
  incomplete?: PlanKind[];
  subAvailableUntil?: number;
  refresh?: string;
  rules?: { id: string; title: string; path: string }[];
  training?: Training[];
  skates?: {
    id: string;
    name: string;
    count: number;
    interval: number;
    dueKey?: string;
  }[];
};

/** The screen also needs source keys for team filters and linked drop-offs.
 * Keep those separate from what is written into another app. */
export type Commitment = {
  plan: Omit<Plan, "include" | "path">;
  teamId?: string;
  gameId?: string;
  role?: "skater" | "goalie";
  dressMinutes?: number;
  declined?: boolean;
  /** A recent final or yesterday’s game stays for Stride’s return trip or Rally’s wrap-up. */
  returnOnly?: boolean;
};
export type Agenda = Omit<Snapshot, "plans" | "skates"> & {
  app: DeviceApp;
  zone: string;
  entries: Commitment[];
  teams: { id: string; name: string }[];
};

export const PLAN_LIMIT = 512;
export const startsIn = (start: number, from: number, to: number) =>
  start >= from && start < to;
export const gameKey = (id: string) => `game-${id}`;

type Fixture = {
  id: string;
  startsAt: number;
  endsAt: number;
  place: string;
  opponent: string;
  teamId: string;
};
export const fixtureKey = (game: Fixture) =>
  deviceKey(
    game.id,
    game.teamId,
    game.opponent,
    game.startsAt,
    game.endsAt,
    game.place,
  );
export const replyKey = (
  scope: string,
  game: Fixture & {
    mine?: { version: number } | null;
    reconfirm: boolean;
    waitlist?: { place: number } | null;
  },
) =>
  deviceKey(
    scope,
    fixtureKey(game),
    game.mine?.version ?? null,
    game.reconfirm,
    game.waitlist?.place ?? null,
  );
/** Keep user-supplied text single-line. Do not split a UTF-16 surrogate pair. */
export function shortText(text: string, length = 300) {
  return text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .trim()
    .slice(0, length)
    .replace(/[\uD800-\uDBFF]$/, "");
}
