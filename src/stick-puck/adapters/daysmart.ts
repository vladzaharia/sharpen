import { Temporal } from "@js-temporal/polyfill";
import { htmlText } from "../../team/league/util";
import { classify } from "../groups";
import { rinkSource } from "../packs/index";
import { assertUniqueRefs, logRejected, splitLocal, zonedEpoch } from "../time";
import {
  type DateRange,
  type GameSide,
  type Pack,
  type Rink,
  type RinkEvent,
  SESSION_KINDS,
  type Session,
  type SessionKind,
  type SessionPosting,
  type SourceRequest,
  type TeamCandidate,
} from "../types";
import {
  baseTitle,
  DAYSMART_PLURAL_ROLES,
  DAYSMART_ROLES,
  pairRoles,
  roleOf,
} from "./pairing";
import { cleanTitle } from "./title";
import { type AdapterDescriptor, hasOnly, REFRESH, recordOf } from "./types";

export type DaysmartConfig = {
  adapter: "daysmart";
  company: string;
  eventTypeId?: string;
  /** Several event types, sent as one `__in` filter; exclusive with `eventTypeId`. */
  eventTypes?: string[];
  /** Sent as `filter[resource.facility_id]`, and the facility a rink serves. Exclusive with `facilityId`. */
  facility?: number;
  /** The role words the titles use; absent for "Goalie", "plural" for "Goalies". */
  roles?: "plural";
  teamNameLike?: string;
  facilityId?: number;
  /** Filters by event type in code only; never sent in the request. */
  keepEventType?: string;
  /** The team name must contain Skater or Goalie. */
  needsRole?: boolean;
};
type Source = DaysmartConfig;
const sourceOf = (rink: Rink, kind: SessionKind): Source | null => {
  const source = rinkSource(rink, kind);
  return source?.adapter === "daysmart" ? source : null;
};
/** The event types of `eventTypes`, de-duplicated and in numeric order, so one set is one request. */
const sortedTypes = (types: string[]) =>
  [...new Set(types)].sort((a, b) => Number(a) - Number(b));
const keyOf = (s: Source, kind: SessionKind) =>
  `daysmart:${kind === "drop-in" ? "drop-in:" : ""}${s.company}:${(s.eventTypes && sortedTypes(s.eventTypes).join(",")) ?? s.eventTypeId ?? ""}:${s.teamNameLike ?? ""}${s.facility === undefined ? "" : `:f${s.facility}`}`;
/** The event types a source keeps; undefined for any. */
const typesOf = (s: Source) =>
  s.eventTypes ?? (s.eventTypeId === undefined ? undefined : [s.eventTypeId]);
/** The facility a source serves, by either field. */
const facilityOf = (s: Source | null) => s?.facility ?? s?.facilityId;
/** How much of a team's description is read for its rules: they stand in its first paragraphs. */
const DESCRIPTION_MAX = 4000;
const LOCKER = /^LR\d+|^locker room/i;

type Resource = { name: string; facilityId: number | null };
type Doc = {
  data: {
    id: string;
    attributes: Record<string, unknown>;
    relationships?: Record<string, { data?: { id?: string } | null }>;
  }[];
  included?: {
    type: string;
    id: string;
    attributes?: Record<string, unknown>;
  }[];
};

const whole = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value);

/** A public locker event belongs to its parent registration, never to an
 * adjacent time or another registration on the same sheet. */
function roomPostings(
  doc: Doc,
  resources: Map<string, Resource>,
  summaries: Map<string, Record<string, unknown>>,
) {
  const events = new Map(doc.data.map((event) => [event.id, event.attributes]));
  const rooms = new Map<string, Map<string, number> | null>();
  for (const { id: ref, attributes: child, relationships } of doc.data) {
    if (
      child.event_type_id !== "L" ||
      child.publish !== true ||
      child.is_private === true ||
      child.vteam_id != null ||
      summaries.get(String(relationships?.summary?.data?.id))?.publish ===
        false ||
      !whole(child.parent_event_id) ||
      child.parent_event_id <= 0
    )
      continue;
    const id = String(child.parent_event_id);
    const parent = events.get(id);
    if (
      parent?.publish !== true ||
      parent.parent_event_id != null ||
      parent.vteam_id != null ||
      !whole(parent.hteam_id) ||
      parent.hteam_id <= 0 ||
      child.hteam_id !== parent.hteam_id ||
      child.start !== parent.start ||
      child.end !== parent.end
    )
      continue;
    const room = resources.get(String(child.resource_id));
    const facility = resources.get(String(parent.resource_id))?.facilityId;
    if (
      !room ||
      !whole(facility) ||
      facility <= 0 ||
      facility !== room.facilityId
    )
      continue;
    const number = /^(?:LR\s*|Locker Room\s+)([1-9]\d?)$/i.exec(room.name)?.[1];
    if (!number) continue;
    const current = rooms.get(id);
    if (current === null) continue;
    const assigned = current ?? new Map<string, number>();
    // Two versions of the same event are a correction, not two rooms.
    if (assigned.has(ref) && assigned.get(ref) !== Number(number)) {
      rooms.set(id, null);
      continue;
    }
    assigned.set(ref, Number(number));
    rooms.set(id, assigned);
  }
  const listed = (id: string) => {
    const assignments = rooms.get(id);
    if (!assignments) return assignments;
    const numbers = new Set(assignments.values());
    if (numbers.size > 2) return null;
    return [...numbers].sort((a, b) => a - b).join(" & ");
  };
  return (id: string, goalieId?: string) => {
    const skater = listed(id);
    const goalie = goalieId ? listed(goalieId) : undefined;
    if (skater === null || goalie === null) return;
    if (skater && goalie && skater !== goalie) return;
    return skater ?? goalie;
  };
}

/** Match only explicit Iceplex instructions. Never pass on free-form
 * descriptions, which may also include organizer names and contacts. */
function iceplexPosting(
  kind: SessionKind,
  title: string,
  team: Record<string, unknown>,
): SessionPosting {
  const body = team.best_description || team.description;
  const text =
    typeof body === "string" ? htmlText(body.slice(0, DESCRIPTION_MAX)) : "";
  const posting: SessionPosting = {};
  if (kind === "drop-in") {
    // Paired goalie registrations can have different eligibility.
    const division =
      /(?:^|[.!?]\s+)Division ([1-9]\d?) or lower(?:[.!?]|$)/i.exec(text);
    if (division && /\bNovice Drop[- ]In Skater\b/i.test(title))
      posting.skaterDivision = Number(division[1]);
    return posting;
  }
  if (/\bLTP Family Stick (?:&|and) Puck\b/i.test(title)) {
    posting.audience = "ltp-family";
    const limit = /\b([1-9]\d?) (?:and|&) under\b/i.exec(title)?.[1];
    const under = /\bchildren under (?:the age of )?([1-9]\d?)\b/i.exec(
      text,
    )?.[1];
    if (limit && limit === under) posting.confirmAge = Number(limit);
  } else if (
    /\b(?:female|women)\b/i.test(title) &&
    /(?:^|[.!?]\s+)(?:Stick (?:&|and) Puck )?for (?:female|women) (?:and|&) non[- ]?binary (?:identifying )?players only\b/i.test(
      text,
    )
  ) {
    posting.audience = "women-nonbinary";
  }
  const gear =
    /(?:^|[.!?]\s+)players must (?:be in|wear) full hockey gear( and (?:bring|provide) their own pucks)?(?:[.!?]|$)/i.exec(
      text,
    );
  if (gear) posting.fullGear = true;
  if (
    gear?.[1] ||
    /(?:^|[.!?]\s+)players must (?:bring|provide) their own pucks(?:[.!?]|$)/i.test(
      text,
    )
  )
    posting.bringPucks = true;
  return posting;
}

/** Spots from an event summary; undefined when it is missing, closed, invite-only or not whole numbers. */
function spotsOf(
  summary: Record<string, unknown> | undefined,
  registerCapacity: unknown,
): Session["spots"] {
  if (!summary) return undefined;
  const status = summary.registration_status;
  if (status !== "open" && status !== "full") return undefined;
  const capacity = whole(summary.composite_capacity)
    ? summary.composite_capacity
    : registerCapacity;
  const remaining = summary.remaining_registration_slots;
  if (!whole(capacity) || capacity <= 0 || !whole(remaining)) return undefined;
  return {
    left: status === "full" ? 0 : Math.min(Math.max(remaining, 0), capacity),
    capacity,
  };
}

const spotsField = (spots: Session["spots"]) => (spots ? { spots } : {});

const withPage = (url: string, page: number) => {
  const u = new URL(url);
  u.searchParams.set("page[number]", String(page));
  return u.toString();
};

export const daysmart: AdapterDescriptor<"daysmart", DaysmartConfig> = {
  id: "daysmart",
  name: "DaySmart Recreation",
  botLine: "asks every {every} for the spots left in each session",
  botExtra:
    "every hour for the league games of teams that use Sharpen and, when a manager adds a team, for that team by name",
  botWait: "that schedule, those games or that team",
  domains: ["daysmartrecreation.com"],
  hostsOf: () => ["api.daysmartrecreation.com"],
  refreshMs: REFRESH,
  reportsSpots: true,
  maxPages: 5,

  isConfig(value): value is DaysmartConfig {
    const v = recordOf(value);
    const optional = (key: string, type: string) =>
      v?.[key] === undefined || typeof v[key] === type;
    return (
      v?.adapter === "daysmart" &&
      hasOnly(v, [
        "adapter",
        "company",
        "eventTypeId",
        "eventTypes",
        "facility",
        "roles",
        "teamNameLike",
        "facilityId",
        "keepEventType",
        "needsRole",
      ]) &&
      typeof v.company === "string" &&
      v.company !== "" &&
      optional("eventTypeId", "string") &&
      (v.eventTypes === undefined ||
        (v.eventTypeId === undefined &&
          Array.isArray(v.eventTypes) &&
          v.eventTypes.length > 0 &&
          v.eventTypes.every(
            (t) => typeof t === "string" && /^\d+$/.test(t),
          ))) &&
      optional("facility", "number") &&
      (v.facility === undefined ||
        (Number.isInteger(v.facility) &&
          (v.facility as number) > 0 &&
          v.facilityId === undefined)) &&
      (v.roles === undefined || v.roles === "plural") &&
      optional("teamNameLike", "string") &&
      optional("facilityId", "number") &&
      (v.facilityId === undefined || Number.isInteger(v.facilityId)) &&
      optional("keepEventType", "string") &&
      optional("needsRole", "boolean")
    );
  },

  plan(rinks, range) {
    const byKey = new Map<string, SourceRequest>();
    for (const kind of SESSION_KINDS)
      for (const rink of rinks) {
        const source = sourceOf(rink, kind);
        if (!source) continue;
        const key = keyOf(source, kind);
        const planned = byKey.get(key);
        if (planned) {
          planned.rinkIds.push(rink.id);
          continue;
        }
        const params = new URLSearchParams({ company: source.company });
        params.set("filter[start_date__gte]", range.from);
        params.set("filter[start_date__lte]", range.to);
        if (source.eventTypes)
          params.set(
            "filter[event_type_id__in]",
            sortedTypes(source.eventTypes).join(","),
          );
        else if (source.eventTypeId)
          params.set("filter[event_type_id]", source.eventTypeId);
        if (source.facility !== undefined)
          params.set("filter[resource.facility_id]", String(source.facility));
        if (source.teamNameLike)
          params.set("filter[homeTeam.name__like]", source.teamNameLike);
        params.set("include", "resource,homeTeam,summary");
        params.set("sort", "start");
        params.set("page[size]", "200");
        params.set("page[number]", "1");
        byKey.set(key, {
          key,
          adapter: "daysmart",
          rinkIds: [rink.id],
          kinds: [kind],
          method: "GET",
          url: `https://api.daysmartrecreation.com/v1/events?${params}`,
          maxBytes: 2_000_000,
        });
      }
    return [...byKey.values()];
  },

  parse(rinks, body, pack, kinds) {
    const doc = JSON.parse(body) as Doc;
    if (!doc || !Array.isArray(doc.data))
      throw new Error("daysmart: no data array");
    if (!Array.isArray(doc.included) && doc.data.length > 0)
      throw new Error("daysmart: no included array");
    const teams = new Map<string, Record<string, unknown>>();
    const resources = new Map<string, Resource>();
    const summaries = new Map<string, Record<string, unknown>>();
    for (const item of doc.included ?? []) {
      const a = item.attributes ?? {};
      if (item.type === "teams") teams.set(item.id, a);
      if (item.type === "event-summaries") summaries.set(item.id, a);
      if (item.type === "resources")
        resources.set(item.id, {
          name: String(a.name ?? "").trim(),
          facilityId: typeof a.facility_id === "number" ? a.facility_id : null,
        });
    }
    const roomsFor =
      pack.id === "seattle"
        ? roomPostings(doc, resources, summaries)
        : undefined;
    const sessions: Session[] = [];
    for (const kind of kinds) {
      const candidates = rinks.filter((r) => sourceOf(r, kind));
      type Part = {
        id: string;
        role: "skater" | "goalie";
        title: string;
        team: Record<string, unknown>;
        rink: Rink;
        resource: Resource;
        startsAt: number;
        endsAt: number;
        attributes: Record<string, unknown>;
        summary: Record<string, unknown> | undefined;
        pair: string;
      };
      const published = (p: Part) =>
        p.attributes.publish === true &&
        p.attributes.is_private !== true &&
        p.team.is_private !== true &&
        p.summary?.publish !== false;
      const invited = (part: Part) =>
        /\binvite[- ]only\b/i.test(part.title) ||
        part.summary?.registration_status === "invite-only";
      const details = (p: Part, group: Session["group"], goalie?: Part) => {
        if (!roomsFor || !published(p)) return {};
        const matched =
          goalie && published(goalie) && goalie.endsAt === p.endsAt;
        const posting: SessionPosting =
          p.rink.id === "kraken" ? iceplexPosting(kind, p.title, p.team) : {};
        if (
          group !== "invite-only" &&
          (invited(p) || (matched && invited(goalie)))
        )
          posting.audience = "invite-only";
        const lockerRooms =
          !goalie || matched ? roomsFor(p.id, goalie?.id) : undefined;
        return {
          ...(lockerRooms && { lockerRooms }),
          ...(Object.keys(posting).length ? { posting } : {}),
        };
      };
      const parts: Part[] = [];
      for (const event of doc.data) {
        const a = event.attributes;
        if (a.parent_event_id != null || a.publish === false) continue;
        if (
          a.event_type_id === "L" &&
          (kind === "drop-in" || pack.id === "seattle")
        )
          continue;
        const resource = resources.get(String(a.resource_id));
        if (!resource)
          throw new Error(`daysmart: unknown resource ${a.resource_id}`);
        if (LOCKER.test(resource.name)) continue;
        const team = teams.get(String(a.hteam_id));
        if (!team) throw new Error(`daysmart: unknown team ${a.hteam_id}`);
        const title = cleanTitle(String(team.name ?? ""));
        const [startDate, startTime] = splitLocal(a.start);
        const [endDate, endTime] = splitLocal(a.end);
        // A rink serves the event when its event type matches; an exact facility wins,
        // and a rink without a facility serves the rest only when all eligible rinks share one company.
        const eligible = candidates.filter((r) => {
          const source = sourceOf(r, kind);
          const types = source ? typesOf(source) : undefined;
          return (
            (types === undefined || types.includes(String(a.event_type_id))) &&
            (source?.keepEventType === undefined ||
              source.keepEventType === String(a.event_type_id))
          );
        });
        const rink =
          eligible.find((r) => {
            const facility = facilityOf(sourceOf(r, kind));
            return facility !== undefined && facility === resource.facilityId;
          }) ??
          (new Set(eligible.map((r) => sourceOf(r, kind)?.company)).size === 1
            ? eligible.find((r) => facilityOf(sourceOf(r, kind)) === undefined)
            : undefined);
        if (!rink) continue;
        const source = sourceOf(rink, kind);
        const words =
          source?.roles === "plural" ? DAYSMART_PLURAL_ROLES : DAYSMART_ROLES;
        const role =
          kind === "drop-in"
            ? (roleOf(title, words) ??
              (source?.needsRole ? undefined : "skater"))
            : "skater";
        if (!role) continue;
        const startsAt = zonedEpoch(startDate, startTime, pack.timeZone);
        const endsAt = zonedEpoch(endDate, endTime, pack.timeZone);
        if (startsAt === null || endsAt === null || endsAt <= startsAt) {
          logRejected(rink.id, event.id);
          continue;
        }
        parts.push({
          id: event.id,
          role,
          title,
          team,
          rink,
          resource,
          startsAt,
          endsAt,
          attributes: a,
          summary: summaries.get(
            String(event.relationships?.summary?.data?.id),
          ),
          pair: `${a.resource_id}|${a.start}|${baseTitle(title, words)}`,
        });
      }
      if (kind === "stick-puck") {
        for (const p of parts) {
          const c = classify(pack, kind, p.title);
          if (!c) continue;
          sessions.push({
            rinkId: p.rink.id,
            ref: p.id,
            kind,
            startsAt: p.startsAt,
            endsAt: p.endsAt,
            surface: p.rink.surfaces?.[p.resource.name] ?? p.resource.name,
            ...spotsField(spotsOf(p.summary, p.attributes.register_capacity)),
            ...details(p, c.group),
            ...c,
          });
        }
        continue;
      }
      const pairs = pairRoles(
        parts.map((p) => ({ pair: p.pair, role: p.role, item: p })),
      );
      for (const { skater: p, goalie } of pairs) {
        const c = classify(pack, kind, p.title, {
          inviteOnly:
            p.summary?.registration_status === "invite-only" ||
            goalie?.summary?.registration_status === "invite-only",
        });
        if (!c) continue;
        const goalieSpots = goalie
          ? spotsOf(goalie.summary, goalie.attributes.register_capacity)
          : undefined;
        sessions.push({
          rinkId: p.rink.id,
          ref: p.id,
          kind,
          startsAt: p.startsAt,
          endsAt: p.endsAt,
          surface: p.rink.surfaces?.[p.resource.name] ?? p.resource.name,
          ...spotsField(spotsOf(p.summary, p.attributes.register_capacity)),
          ...(goalieSpots ? { goalies: goalieSpots } : {}),
          ...details(p, c.group, goalie),
          ...c,
        });
      }
    }
    assertUniqueRefs(sessions);
    return sessions;
  },

  merge(bodies) {
    const docs = bodies.map((body) => JSON.parse(body) as Doc);
    const seen = new Set<string>();
    const included: NonNullable<Doc["included"]> = [];
    for (const item of docs.flatMap((doc) => doc.included ?? [])) {
      const key = `${item.type}:${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      included.push(item);
    }
    return JSON.stringify({
      ...docs[0],
      data: docs.flatMap((doc) => doc.data ?? []),
      included,
    });
  },

  next(request, body) {
    const page = (
      JSON.parse(body) as { meta?: { page?: Record<string, unknown> } }
    ).meta?.page;
    const current = Number(
      new URL(request.url).searchParams.get("page[number]") ?? 1,
    );
    const last = Number(page?.["last-page"]);
    if (page?.["last-page"] == null || !Number.isFinite(last))
      throw new Error("daysmart: no last-page");
    if (current >= last) return null;
    return { ...request, url: withPage(request.url, current + 1) };
  },
};

const API = "https://api.daysmartrecreation.com/v1";

/** One date-ranged request for a company's league games, with teams, sheet and locker rooms. */
export function gamesRequest(company: string, range: DateRange): SourceRequest {
  const params = new URLSearchParams({ company });
  params.set("filter[event_type_id]", "g");
  params.set("filter[start_date__gte]", range.from);
  params.set("filter[start_date__lte]", range.to);
  params.set(
    "include",
    "homeTeam,visitingTeam,resource.facility,league,lockers.resource",
  );
  params.set("sort", "start");
  params.set("page[size]", "200");
  params.set("page[number]", "1");
  return {
    key: `games:${company}`,
    adapter: "daysmart",
    rinkIds: [],
    kinds: [],
    games: { company },
    method: "GET",
    url: `${API}/events?${params}`,
    maxBytes: 2_000_000,
  };
}

/** One request for the teams whose name contains the text. */
export function teamsRequest(company: string, name: string): SourceRequest {
  const params = new URLSearchParams({ company });
  params.set("filter[name__like]", `%${name.replaceAll("%", "")}%`);
  params.set("include", "season");
  params.set("sort", "-id");
  params.set("page[size]", "20");
  return {
    key: `search-${company}-${name.toLowerCase()}`,
    adapter: "daysmart",
    rinkIds: [],
    kinds: [],
    lookup: { company, name },
    method: "GET",
    url: `${API}/teams?${params}`,
    maxBytes: 500_000,
  };
}

export type FoundTeam = TeamCandidate & {
  seasonId: string;
  status: string;
};
/** `more`: the search has more teams than the page holds. */
export type FoundTeams = { teams: FoundTeam[]; more: boolean };

/** Teams of a search response; throws on a reshaped payload. */
export function parseTeams(body: string): FoundTeams {
  const doc = JSON.parse(body) as Doc;
  if (!doc || !Array.isArray(doc.data))
    throw new Error("daysmart: no data array");
  const seasons = new Map<string, string>();
  for (const item of doc.included ?? [])
    if (item.type === "seasons")
      seasons.set(item.id, String(item.attributes?.name ?? ""));
  const page = (doc as { meta?: { page?: Record<string, unknown> } }).meta
    ?.page;
  const teams = doc.data.map((team) => {
    const a = team.attributes;
    if (typeof a.name !== "string")
      throw new Error("daysmart: team without name");
    const id = Number(team.id);
    if (!Number.isInteger(id)) throw new Error(`daysmart: team id ${team.id}`);
    const seasonId = a.season_id == null ? "" : String(a.season_id);
    return {
      id,
      name: a.name.trim(),
      season: seasons.get(seasonId) || seasonId,
      seasonId,
      status: String(a.status ?? ""),
    };
  });
  const more =
    Number(page?.["last-page"]) > 1 || Number(page?.total) > teams.length;
  return { teams, more };
}

const epochOf = (value: unknown): number => {
  const seconds = Date.parse(`${String(value)}Z`) / 1000;
  if (!Number.isFinite(seconds)) throw new Error(`daysmart: bad time ${value}`);
  return seconds;
};

/** League games with their locker rooms; throws on a reshaped payload. Times come from the GMT fields; `publish` is not read. */
export function parseGames(
  pack: Pack,
  company: string,
  body: string,
  fetchedAt: number,
): RinkEvent[] {
  const doc = JSON.parse(body) as Doc;
  if (!doc || !Array.isArray(doc.data))
    throw new Error("daysmart: no data array");
  if (!Array.isArray(doc.included) && doc.data.length > 0)
    throw new Error("daysmart: no included array");
  const teams = new Map<string, string>();
  const resources = new Map<string, Resource>();
  const facilities = new Map<string, string>();
  const children = new Map<string, Record<string, unknown>>();
  for (const item of doc.included ?? []) {
    const a = item.attributes ?? {};
    if (item.type === "teams") teams.set(item.id, String(a.name ?? "").trim());
    if (item.type === "facilities")
      facilities.set(item.id, String(a.name ?? "").trim());
    if (item.type === "events") children.set(item.id, a);
    if (item.type === "resources")
      resources.set(item.id, {
        name: String(a.name ?? "").trim(),
        facilityId: typeof a.facility_id === "number" ? a.facility_id : null,
      });
  }
  const mine = pack.rinks.filter((rink) =>
    SESSION_KINDS.some((kind) => sourceOf(rink, kind)?.company === company),
  );
  /** The local wall clock of a last-change time; the later of two readings when the hour repeats. Null when absent. */
  const modified = (value: unknown): number | null => {
    if (value == null) return null;
    const [date, time] = splitLocal(value);
    return Math.floor(
      Temporal.PlainDateTime.from(`${date}T${time}`).toZonedDateTime(
        pack.timeZone,
        { disambiguation: "later" },
      ).epochMilliseconds / 1000,
    );
  };
  const skip = (id: string, reason: string) =>
    console.warn(
      JSON.stringify({ event: "rink_game_skipped", company, id, reason }),
    );
  const resourceOf = (id: unknown) => {
    const found = resources.get(String(id));
    if (!found) throw new Error(`daysmart: unknown resource ${id}`);
    return found;
  };
  const events: RinkEvent[] = [];
  const seen = new Set<string>();
  for (const game of doc.data) {
    const a = game.attributes;
    if (a.event_type_id !== "g" || a.parent_event_id != null) continue;
    if (seen.has(game.id)) {
      skip(game.id, "repeated");
      continue;
    }
    seen.add(game.id);
    const startsAt = epochOf(a.start_gmt);
    const endsAt = epochOf(a.end_gmt);
    if (endsAt <= startsAt) {
      skip(game.id, "ends before it starts");
      continue;
    }
    const sheet = resourceOf(a.resource_id);
    const side = (id: unknown): GameSide => {
      if (id == null) return { id: null, name: null, lockerRoom: null };
      const name = teams.get(String(id));
      if (name === undefined) throw new Error(`daysmart: unknown team ${id}`);
      return { id: Number(id), name, lockerRoom: null };
    };
    const home = side(a.hteam_id);
    const away = side(a.vteam_id);
    let changed = modified(a.mod_d);
    const lockers = game.relationships?.lockers?.data;
    for (const ref of Array.isArray(lockers) ? lockers : []) {
      const child = children.get(String((ref as { id?: unknown }).id));
      if (!child)
        throw new Error(`daysmart: unknown locker ${JSON.stringify(ref)}`);
      const childChanged = modified(child.mod_d);
      if (childChanged !== null) changed = Math.max(changed ?? 0, childChanged);
      const room = resourceOf(child.resource_id).name;
      if (home.id !== null && child.hteam_id === a.hteam_id)
        home.lockerRoom = room;
      else if (away.id !== null && child.vteam_id === a.vteam_id)
        away.lockerRoom = room;
    }
    if (changed === null) skip(game.id, "no change time");
    // A pack rink only when the game is on one of its surfaces or in its facility.
    const localRink = mine.find((r) => {
      const source = sourceOf(r, "stick-puck");
      return (
        (facilityOf(source) !== undefined &&
          facilityOf(source) === sheet.facilityId) ||
        (r.surfaces !== undefined && Object.hasOwn(r.surfaces, sheet.name))
      );
    });
    // Away games can be at a pack rink served by a different booking system.
    // Only an unambiguous facility name can identify it across systems.
    const venue = facilities.get(String(sheet.facilityId));
    const named =
      !localRink && venue ? pack.rinks.filter((r) => r.name === venue) : [];
    const rink = localRink ?? (named.length === 1 ? named[0] : undefined);
    events.push({
      id: `${company}:${game.id}`,
      startsAt,
      endsAt,
      rink: rink?.name ?? venue ?? sheet.name,
      rinkId: rink?.id ?? null,
      sheet: rink?.surfaces?.[sheet.name] ?? sheet.name,
      home,
      away,
      changedAt: changed ?? Math.floor(fetchedAt / 1000),
      fetchedAt,
    });
  }
  return events;
}
