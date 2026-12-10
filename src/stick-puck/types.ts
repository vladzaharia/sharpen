export type PackId = "seattle";
export type SourceConfig =
  | {
      adapter: "daysmart";
      company: string;
      eventTypeId?: string;
      teamNameLike?: string;
      facilityId?: number;
      /** Filters by event type in code only; never sent in the request. */
      keepEventType?: string;
      /** The team name must contain Skater or Goalie. */
      needsRole?: boolean;
    }
  | { adapter: "rectimes"; facility: string; venueId: number }
  | { adapter: "bond"; slug: string };
/** url: the arena's information link. surfaces: trimmed source surface name → display name; unknown names pass through. */
export type Rink = {
  id: string;
  name: string;
  url: string;
  source: SourceConfig;
  /** Absent: the rink lists no drop-ins. */
  dropIn?: SourceConfig;
  /** The Drop in message's Arena site link; defaults to `url`. */
  dropInUrl?: string;
  surfaces?: Record<string, string>;
};
export type Pack = {
  id: PackId;
  name: string;
  timeZone: string;
  rinks: Rink[];
};
export type SessionKind = "stick-puck" | "drop-in";
/** The post kind of each session kind's week post. */
export const SP_KIND = "sp-week";
export const DI_KIND = "di-week";
export const SESSION_KINDS: readonly SessionKind[] = ["stick-puck", "drop-in"];
export type SessionGroup =
  | "youth-family"
  | "female"
  | "named"
  | "45-plus"
  | "invite-only"
  | "skills"
  | "youth";
export const KIND_GROUPS: Record<SessionKind, readonly SessionGroup[]> = {
  "stick-puck": ["youth-family", "female"],
  "drop-in": ["named", "45-plus", "invite-only", "skills", "female", "youth"],
};
/** The hours a post can go out: a US clock change never lands in them, so a stored choice stays valid. */
export const SP_HOURS: readonly number[] = Array.from(
  { length: 18 },
  (_, i) => i + 6,
);
/** ISO weekdays the post can go out on, in the order the form lists them: Thursday through Monday. */
export const SP_DAYS: readonly number[] = [4, 5, 6, 7, 1];
export type GroupKey = `${SessionKind}:${SessionGroup}`;
/** Settings order, and the order of the card select's options. */
export const GROUP_KEYS: readonly GroupKey[] = [
  "stick-puck:youth-family",
  "stick-puck:female",
  "drop-in:named",
  "drop-in:45-plus",
  "drop-in:invite-only",
  "drop-in:skills",
  "drop-in:female",
  "drop-in:youth",
];
export type Spots = { left: number; capacity: number };
export type Session = {
  rinkId: string;
  ref: string;
  kind: SessionKind; // required in memory; readers fill "stick-puck" for legacy data
  startsAt: number; // epoch s
  endsAt: number;
  surface?: string;
  spots?: Spots; // skaters, for a drop-in
  goalies?: Spots; // drop-in only
  name?: string; // drop-in variant ("Novice", "Lunch hockey", "DBHL"); absent for the plain unnamed one
  group?: SessionGroup; // absent = plain; plain always posts
};
export type DateRange = { from: string; to: string }; // ISO dates, inclusive, pack-local
export type SourceRequest = {
  key: string;
  rinkIds: string[];
  kinds: SessionKind[];
  method: "GET" | "POST";
  url: string;
  body?: string;
  headers?: Record<string, string>;
  maxBytes: number;
};
export interface Adapter {
  reportsSpots?: boolean; // its sessions can carry spots: the feed refreshes them hourly
  plan(rinks: Rink[], range: DateRange): SourceRequest[];
  merge?(bodies: string[]): string; // one document from the pages of a paged request, so parse can pair across pages
  parse(
    rinks: Rink[],
    body: string,
    pack: Pack,
    kinds: readonly SessionKind[],
  ): Session[]; // throws on an unreadable payload
  next?(request: SourceRequest, body: string): SourceRequest | null; // daysmart paging only
}
/** kind absent = Stick and Puck (snapshots stored before drop-ins, and the many test literals). */
export type RinkStatus = {
  id: string;
  kind?: SessionKind;
  fetchedAt: number | null;
  stale: boolean;
}; // fetchedAt: epoch ms of last success
export type WeekSnapshot = {
  from: string;
  sessions: Session[];
  rinks: RinkStatus[];
  version: string;
};
export interface RinkWeekSource {
  week(from: string): Promise<WeekSnapshot>;
}
export type RinkPort = { feed(packId: PackId): RinkWeekSource };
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
