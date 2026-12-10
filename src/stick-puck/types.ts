export type PackId = "seattle";
export type SourceConfig =
  | {
      adapter: "daysmart";
      company: string;
      eventTypeId?: string;
      teamNameLike?: string;
      facilityId?: number;
    }
  | { adapter: "rectimes"; facility: string; venueId: number }
  | { adapter: "bond"; slug: string };
/** url: the arena's information link. surfaces: trimmed source surface name → display name; unknown names pass through. */
export type Rink = {
  id: string;
  name: string;
  url: string;
  source: SourceConfig;
  surfaces?: Record<string, string>;
};
export type Pack = {
  id: PackId;
  name: string;
  timeZone: string;
  rinks: Rink[];
};
export type Session = {
  rinkId: string;
  ref: string;
  startsAt: number;
  endsAt: number;
  surface?: string;
  spots?: { left: number; capacity: number };
}; // epoch s
export type DateRange = { from: string; to: string }; // ISO dates, inclusive, pack-local
export type SourceRequest = {
  key: string;
  rinkIds: string[];
  method: "GET" | "POST";
  url: string;
  body?: string;
  headers?: Record<string, string>;
  maxBytes: number;
};
export interface Adapter {
  reportsSpots?: boolean; // its sessions can carry spots: the feed refreshes them hourly
  plan(rinks: Rink[], range: DateRange): SourceRequest[];
  parse(rinks: Rink[], body: string, pack: Pack): Session[]; // throws on an unreadable payload
  next?(request: SourceRequest, body: string): SourceRequest | null; // daysmart paging only
}
export type RinkStatus = {
  id: string;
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
export const sessionKey = (
  s: Pick<Session, "rinkId" | "startsAt" | "surface">,
) => `${s.rinkId}:${s.startsAt}:${s.surface ?? ""}`;
