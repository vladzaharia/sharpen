import type { SourceConfig } from "./adapters/index";
import type { PackId } from "./packs/index";

export type { PackId, SourceConfig };
/** url: the arena's information link. surfaces: trimmed source surface name → display name; unknown names pass through, and an empty display name (a rink's only sheet) means the session has no surface. */
export type Rink = {
  id: string;
  name: string;
  /** What players call it, where the name is too long for a message's first line. */
  short?: string;
  url: string;
  /** Absent: the rink lists no Stick and Puck. */
  source?: SourceConfig;
  /** Absent: the rink lists no drop-ins. */
  dropIn?: SourceConfig;
  /** The Drop in message's Arena site link; defaults to `url`. */
  dropInUrl?: string;
  surfaces?: Record<string, string>;
  /** A region id of its pack. */
  region?: string;
};
/** The rinks a server follows: every rink, or the rinks of the chosen regions (by id) plus the chosen rinks. */
export type Follow = { all: boolean; regions: string[]; rinks: string[] };
/** A group of rinks a pack declares, for choosing among them. */
export type Region = { id: string; name: string };
/** A group a pack declares: the switch is `kind:group`, and `name` is what people read. */
export type PackGroup = { kind: SessionKind; group: string; name: string };
/** The rule that puts a session of a kind in a group. A pack lists them in order; the first that matches wins. */
export type GroupRule = {
  kind: SessionKind;
  group: string;
  test: (title: string, flags?: { inviteOnly?: boolean }) => boolean;
};
/** A drop-in a pack counts as its plain one (posts by default). `test` runs on the display name; `named` keeps that name as a label on the plain drop-in. */
export type PlainRule = { test: RegExp; named?: boolean };
export type Pack<Id extends string = string> = {
  id: Id;
  name: string;
  timeZone: string;
  /** What people call each DaySmart company the pack lists, by company id. */
  companies?: Record<string, string>;
  /** Requests a day this pack may use. */
  dailyBudget: number;
  /** Requests a day to any one host; absent means no per-host cap. */
  hostDaily?: { default: number; hosts?: Record<string, number> };
  /** Overrides each adapter's `refreshMs` for this pack; absent means the adapter's. */
  refreshMs?: { spots: number; plain: number };
  regions?: readonly Region[];
  rinks: Rink[];
  /** The fixed groups of this area, in settings order. */
  groups: readonly PackGroup[];
  rules: readonly GroupRule[];
  /** The plain drop-ins of this area; any other drop-in outside a group is a named one. Absent: only a drop-in with no name is plain. */
  plain?: readonly PlainRule[];
  /** How a drop-in title reduces to its display name; absent means `dropInName`. */
  dropInName?: (title: string) => string;
  /** Titles that are never posted, by kind. */
  never: Record<SessionKind, readonly RegExp[]>;
};
export type SessionKind = "stick-puck" | "drop-in";
/** The post kind of each session kind's week post. */
export const SP_KIND = "sp-week";
export const DI_KIND = "di-week";
export const SESSION_KINDS: readonly SessionKind[] = ["stick-puck", "drop-in"];
/** A pack group's id, or "named" for a drop-in that carries its own name. */
export type SessionGroup = string;
/** The hours a post can go out: a US clock change never lands in them, so a stored choice stays valid. */
export const SP_HOURS: readonly number[] = Array.from(
  { length: 18 },
  (_, i) => i + 6,
);
/** ISO weekdays the post can go out on, in the order the form lists them: Thursday through Monday. */
export const SP_DAYS: readonly number[] = [4, 5, 6, 7, 1];
export type GroupKey = `${SessionKind}:${string}`;
/** One named drop-in's switch: its name's key (`nameKey`). */
export type NamedKey = `drop-in:named:${string}`;
export const NAMED_PREFIX = "drop-in:named:";
/** At most this many named switches are stored. */
export const NAMED_MAX = 50;
/** `capacity` is absent when the site states none ("N spots left" or full only). */
export type Spots = { left: number; capacity?: number };
/** Structured details from the public posting. Keep the source's prose and
 * contact details out of the feed and the attendance key. */
export type SessionPosting = {
  audience?: "invite-only" | "women-nonbinary" | "ltp-family";
  confirmAge?: number;
  skaterDivision?: number;
  fullGear?: true;
  bringPucks?: true;
};
export type Session = {
  rinkId: string;
  ref: string;
  kind: SessionKind; // required in memory; readers fill "stick-puck" for legacy data
  startsAt: number; // epoch s
  endsAt: number;
  surface?: string;
  /** Explicit public assignment for this listing. Never part of a pick's key. */
  lockerRooms?: string;
  posting?: SessionPosting;
  spots?: Spots; // skaters, for a drop-in
  goalies?: Spots; // drop-in only
  name?: string; // drop-in variant ("Novice", "Lunch hockey", "DBHL"); absent for the plain unnamed one
  group?: SessionGroup; // absent = plain; plain always posts
};
export type DateRange = { from: string; to: string }; // ISO dates, inclusive, pack-local
export type SourceRequest = {
  key: string;
  /** The booking system that plans, pages and reads it. */
  adapter: SourceConfig["adapter"];
  rinkIds: string[];
  kinds: SessionKind[];
  method: "GET" | "POST";
  url: string;
  body?: string;
  headers?: Record<string, string>;
  maxBytes: number;
  /** Earliest day a bounded listing must cover to replace this request's sessions. */
  since?: string;
  /** The plan's last date (`range.to`), which `next` compares against; set by the adapter in `plan`. Not part of `key`; the feed ignores it. */
  until?: string;
  /** One calendar lookup for recurring activities found across a paged search. */
  seriesCalendar?: { id: number; activities: number[] };
  /** League games of one DaySmart company; the feed stores events, not sessions. */
  games?: { company: string };
  /** A team search of one DaySmart company; the feed caches the teams. */
  lookup?: { company: string; name: string };
};
/** kind absent = Stick and Puck (snapshots stored before drop-ins, and the many test literals). */
export type RinkStatus = {
  id: string;
  kind?: SessionKind;
  fetchedAt: number | null;
  stale: boolean;
  /** Last pack-local date the source lists, when it lists only the next days. */
  listedTo?: string;
}; // fetchedAt: epoch ms of last success
export type WeekSnapshot = {
  from: string;
  sessions: Session[];
  rinks: RinkStatus[];
  version: string;
};
/** The rinks a server follows, as it tells the feed when it reads a week. */
export type Interest = {
  serverId: string;
  rinks: readonly string[];
  revision?: number;
};
export interface RinkWeekSource {
  /** With interest: records it and returns only those rinks' sessions and statuses. Without: every rink (tests, tools). */
  week(from: string, interest?: Interest): Promise<WeekSnapshot>;
}
/** One side of a game; id and name are null while a playoff slot has no team. */
export type GameSide = {
  id: number | null;
  name: string | null;
  lockerRoom: string | null;
};
/** A league game; `id` is the company and DaySmart's event id. Times are epoch seconds, `fetchedAt` is epoch ms; `changedAt` is the later of the game's and its locker rooms' last change. */
export type RinkEvent = {
  id: string;
  startsAt: number;
  endsAt: number;
  /** The pack rink's name when the game is at one, else the venue DaySmart names. */
  rink: string;
  /** The pack rink's id; null at a venue outside the pack. */
  rinkId: string | null;
  sheet: string;
  home: GameSide;
  away: GameSide;
  changedAt: number;
  fetchedAt: number;
};
export type TeamCandidate = { id: number; name: string; season: string };
/** `pending`: the team search has not run yet; ask again later. */
export type GamesLookup =
  | { status: "matched"; team: TeamCandidate }
  | { status: "candidates"; candidates: TeamCandidate[] }
  | { status: "pending" }
  /** Too many searches are waiting; ask again later. */
  | { status: "busy" };
export interface RinkGamesSource {
  /** Registers the server's interest in the team when exactly one matches; never a best guess. Registrations are shared per pack; a company is fetched while any server has a team there. */
  games(query: {
    serverId: string;
    company: string;
    teamName: string;
    seasonHint?: string;
  }): Promise<GamesLookup>;
  registerTeam(query: {
    serverId: string;
    company: string;
    teamId: number;
  }): Promise<void>;
  unregisterTeam(query: {
    serverId: string;
    company: string;
    teamId: number;
  }): Promise<void>;
  /** When the games of a company were last fetched (epoch ms) and whether the last attempt failed; a failed fetch keeps the earlier events. */
  gamesStatus(query: {
    company: string;
  }): Promise<{ fetchedAt: number | null; failing: boolean }>;
  /** Stored games of these teams starting in [from, to) epoch seconds, in time order; never fetches. */
  rinkEvents(query: {
    teams: { company: string; id: number }[];
    from: number;
    to: number;
  }): Promise<RinkEvent[]>;
}
export type RinkPort = {
  /** This server's id, passed only to the feed. */
  serverId: string;
  feed(packId: PackId): RinkWeekSource & RinkGamesSource;
};
export const kindOf = (x: { kind?: SessionKind }): SessionKind =>
  x.kind ?? "stick-puck";
export const sessionKey = (
  s: Pick<Session, "rinkId" | "startsAt" | "surface" | "name"> & {
    kind?: SessionKind;
  },
) =>
  kindOf(s) === "drop-in"
    ? `${s.rinkId}:${s.startsAt}:${s.surface ?? ""}:drop-in:${s.name ?? ""}`
    : `${s.rinkId}:${s.startsAt}:${s.surface ?? ""}`; // unchanged, so stored picks keep working
