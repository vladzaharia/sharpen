import { classify } from "../groups";
import { rinkSource } from "../packs/index";
import { addDays, assertUniqueRefs, logRejected, zonedEpoch } from "../time";
import {
  type Pack,
  type Rink,
  SESSION_KINDS,
  type Session,
  type SessionKind,
  type SourceRequest,
} from "../types";
import { baseTitle, pairRoles, REGISTRATION_ROLES, roleOf } from "./pairing";
import { cleanTitle } from "./title";
import { type AdapterDescriptor, hasOnly, REFRESH, recordOf } from "./types";

const INSTANCES = [
  "vancouver",
  "westvanrec",
  "burnaby",
  "cityofportcoquitlam",
] as const;

export type ActivenetConfig = {
  adapter: "activenet";
  /** The recreation site's slug on the shared host. */
  instance: (typeof INSTANCES)[number];
  /** Site filters sent in the search; absent for none. */
  centers?: number[];
  /** Public calendar that lists the individual meetings of family and adult fun hockey. */
  seriesCalendar?: number;
  categories?: number[];
  types?: number[];
  /** Keyword sent in the search. Every rink of an instance and kind uses the same one. */
  query?: string;
  /** The name the system lists the rink under: its `site`, or its location label without a leading "*" or "Program Location: ". */
  facility: string;
  /** Other names the system lists the same rink under, such as its sheets. */
  aliases?: string[];
  /** Text that goalie titles end with and skater titles do not, such as " (18+)". */
  goalieSuffix?: string;
};

const HOST = "anc.ca.apm.activecommunities.com";
const ORIGIN = `https://${HOST}`;
/** Asked for; the system gives 20 on most instances. */
const PER_PAGE = 50;
const TTL_MS = 15 * 60_000;

const sourceOf = (rink: Rink, kind: SessionKind): ActivenetConfig | null => {
  const source = rinkSource(rink, kind);
  return source?.adapter === "activenet" ? source : null;
};

const whole = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value);

const instanceOf = (request: SourceRequest) =>
  new URL(request.url).pathname.split("/")[1] ?? "";
const searchPage = (instance: string) =>
  `${ORIGIN}/${instance}/activity/search?onlineSiteId=0&activity_select_param=2&viewMode=list&locale=en-US`;
const pageInfo = (page: number) =>
  JSON.stringify({
    order_by: "Date range",
    page_number: page,
    total_records_per_page: PER_PAGE,
  });

/** The page a planned request asks for. */
function pageOf(request: SourceRequest): number {
  const info = recordOf(JSON.parse(request.headers?.page_info ?? "null"));
  if (!whole(info?.page_number)) throw new Error("activenet: no page number");
  return info.page_number;
}

/** A numbered list, or a value that is not one. */
const idList = (value: unknown): value is number[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((id) => whole(id) && id > 0);

/** The ids of every rink's list, sorted; empty (no filter) when any rink sets none. */
function union(lists: (number[] | undefined)[]): number[] {
  if (lists.some((list) => list === undefined)) return [];
  return [...new Set(lists.flat() as number[])].sort((a, b) => a - b);
}

/** A facility name without a leading "*" or "Program Location: ". */
const cleanName = (name: string) =>
  name
    .replace(/^\s*\*\s*/, "")
    .replace(/^Program Location:\s*/i, "")
    .trim();
const nameKey = (name: string) => cleanName(name).toLowerCase();

/** The names an activity is listed under: its site and its location label. */
function labelsOf(item: Record<string, unknown>): string[] {
  const site = typeof item.site === "string" ? item.site : "";
  const label = recordOf(item.location)?.label;
  return [site, typeof label === "string" ? label : ""].filter((s) => s !== "");
}

const STICK_PUCK =
  /\bstick\b[\s,]*(?:&|and|n)?\s*puck\b|\bshoot\s*(?:&|and)\s*score\b/i;
const DROP_IN = /\bhockey\b/i;
const CLOCK = /^(?:(noon|midnight)|(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?)$/i;

/** "Noon", "11:45 AM" or "1 PM" as a 24-hour "HH:MM:00"; throws on anything else. */
function clockOf(text: string): string {
  const match = CLOCK.exec(text.trim());
  if (!match) throw new Error(`activenet: malformed time ${text}`);
  const [, word, hour, minute, meridiem] = match;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (word) return word.toLowerCase() === "noon" ? "12:00:00" : "00:00:00";
  const h = Number(hour);
  const m = Number(minute ?? 0);
  if (h < 1 || h > 12 || m > 59)
    throw new Error(`activenet: malformed time ${text}`);
  const hours = (h % 12) + (meridiem?.toLowerCase() === "p" ? 12 : 0);
  return `${pad(hours)}:${pad(m)}:00`;
}

/** The start and end clock of "Noon - 1:15 PM"; throws on anything else. */
function rangeOf(value: unknown): [string, string] {
  const parts =
    typeof value === "string" ? cleanTitle(value).split(/\s+[-–]\s+/) : [];
  if (parts.length !== 2)
    throw new Error(`activenet: malformed time range ${value}`);
  return [clockOf(parts[0] as string), clockOf(parts[1] as string)];
}

/** Spots only when the system states them: a count, a capacity and a status. Before pre-registration opens it states none. */
function spotsOf(item: Record<string, unknown>): Session["spots"] {
  const { openings, total_open: capacity } = item;
  const left =
    typeof openings === "string" && /^\d+$/.test(openings.trim())
      ? Number(openings)
      : openings;
  const status = recordOf(item.urgent_message)?.status_description;
  if (
    !whole(left) ||
    !whole(capacity) ||
    capacity <= 0 ||
    typeof status !== "string" ||
    status.trim() === ""
  )
    return undefined;
  return { left: Math.min(Math.max(left, 0), capacity), capacity };
}

type Doc = {
  headers: Record<string, unknown>;
  items: unknown[];
  centers?: unknown;
};

/** The response's headers and activities; throws when it is not a successful activity list. */
function docOf(body: string): Doc {
  const doc = recordOf(JSON.parse(body));
  const headers = recordOf(doc?.headers);
  const items = recordOf(doc?.body)?.activity_items;
  if (headers?.response_code !== "0000" || !Array.isArray(items))
    throw new Error("activenet: not an activity list");
  return { headers, items, centers: recordOf(doc?.body)?.series_centers };
}

/** The activities of a response, each with an id and a name. */
function itemsOf(doc: Doc): Record<string, unknown>[] {
  const items = doc.items.map((value) => {
    const item = recordOf(value);
    if (
      !item ||
      typeof item.name !== "string" ||
      !(whole(item.id) || (typeof item.id === "string" && item.id !== ""))
    )
      throw new Error("activenet: activity without an id or a name");
    return item;
  });
  // A payload that names no place anywhere is a reshaped one, not an empty schedule.
  if (items.length > 0 && !items.some((item) => labelsOf(item).length > 0))
    throw new Error("activenet: no activity names a place");
  return items;
}

const seriesId = (item: Record<string, unknown>) =>
  whole(item.id) &&
  (item.only_one_day === false || item.date_range_end) &&
  typeof item.name === "string" &&
  /^\|?(adult|family) fun hockey\|?$/i.test(item.name.trim()) &&
  !/^cancel/i.test(
    String(recordOf(item.urgent_message)?.status_description ?? "").trim(),
  )
    ? item.id
    : null;

const calendarPath = "/rest/onlinecalendar/multicenter/events";
const calendarRequest = (request: SourceRequest) =>
  new URL(request.url).pathname.endsWith(calendarPath);

function meetingTime(value: unknown, timeZone: string): number | null {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
  )
    throw new Error("activenet: malformed meeting time");
  return zonedEpoch(value.slice(0, 10), value.slice(11), timeZone);
}

/** Expand only the meetings the public calendar actually lists. Series openings apply to the whole program. */
function meetings(
  centers: unknown,
  items: Record<string, unknown>[],
  rinks: Rink[],
  pack: Pack,
): Session[] {
  if (centers === undefined) return [];
  if (!Array.isArray(centers)) throw new Error("activenet: not a calendar");
  const byId = new Map(
    items.flatMap((item) => {
      const id = seriesId(item);
      return id === null ? [] : [[id, item] as const];
    }),
  );
  const sessions: Session[] = [];
  for (const center of centers) {
    const group = recordOf(center);
    if (
      typeof group?.center_name !== "string" ||
      !Array.isArray(group.events) ||
      group.events.length !== group.total
    )
      throw new Error("activenet: missing calendar center or meetings");
    const facility = nameKey(group.center_name);
    const rink = rinks.find((r) => {
      const source = sourceOf(r, "drop-in");
      return source && nameKey(source.facility) === facility;
    });
    if (!rink) continue;
    for (const raw of group.events) {
      const event = recordOf(raw);
      if (!event || !whole(event.event_item_id))
        throw new Error("activenet: meeting without an activity");
      const item = byId.get(event.event_item_id);
      if (!item || !labelsOf(item).some((label) => nameKey(label) === facility))
        continue;
      const startsAt = meetingTime(event.start_time, pack.timeZone);
      const endsAt = meetingTime(event.end_time, pack.timeZone);
      const ref = `${item.id}:${event.start_time}`;
      if (startsAt === null || endsAt === null || endsAt <= startsAt) {
        logRejected(rink.id, ref);
        continue;
      }
      const classified = classify(
        pack,
        "drop-in",
        cleanTitle(String(item.name)),
      );
      if (classified)
        sessions.push({
          rinkId: rink.id,
          kind: "drop-in",
          ref,
          startsAt,
          endsAt,
          ...classified,
        });
    }
  }
  return sessions;
}

export const activenet: AdapterDescriptor<"activenet", ActivenetConfig> = {
  id: "activenet",
  name: "ActiveNet",
  botLine: "asks every {every} for the spots left in each session",
  botWait: "that schedule",
  domains: ["activecommunities.com"],
  hostsOf: () => [HOST],
  refreshMs: REFRESH,
  reportsSpots: true,
  maxPages: 10, // The calendar read uses the same bounded cursor as search pages.

  isConfig(value): value is ActivenetConfig {
    const v = recordOf(value);
    const text = (field: unknown) => typeof field === "string" && field !== "";
    return (
      v?.adapter === "activenet" &&
      hasOnly(v, [
        "adapter",
        "instance",
        "centers",
        "seriesCalendar",
        "categories",
        "types",
        "query",
        "facility",
        "aliases",
        "goalieSuffix",
      ]) &&
      INSTANCES.includes(v.instance as never) &&
      (v.centers === undefined || idList(v.centers)) &&
      (v.seriesCalendar === undefined ||
        (whole(v.seriesCalendar) &&
          v.seriesCalendar > 0 &&
          idList(v.centers))) &&
      (v.categories === undefined || idList(v.categories)) &&
      (v.types === undefined || idList(v.types)) &&
      (v.query === undefined || text(v.query)) &&
      text(v.facility) &&
      (v.aliases === undefined ||
        (Array.isArray(v.aliases) &&
          v.aliases.length > 0 &&
          v.aliases.every(text))) &&
      (v.goalieSuffix === undefined || text(v.goalieSuffix))
    );
  },

  handshake: {
    scope: (request) => `activenet:${instanceOf(request)}`,
    request: (request) => ({
      key: `${request.key}:session`,
      adapter: request.adapter,
      rinkIds: request.rinkIds,
      kinds: request.kinds,
      method: "GET",
      url: searchPage(instanceOf(request)),
      maxBytes: 1_000_000,
    }),
    read(response) {
      const token = /csrfToken\s*=\s*"([\w-]{8,})"/.exec(response.body)?.[1];
      if (!token) throw new Error("activenet: no token on the search page");
      return { token };
    },
    apply(request, credential) {
      if (!credential.token) throw new Error("activenet: no token");
      return {
        ...request,
        headers: {
          ...request.headers,
          "x-csrf-token": credential.token,
          cookie: credential.cookie,
          origin: ORIGIN,
          referer: searchPage(instanceOf(request)),
        },
      };
    },
    // A JSON body that is not a success means the session is gone; so does a page of HTML in its place.
    // Any other body is left to `parse`, which fails on it in the normal way.
    expired(body) {
      try {
        const code = recordOf(
          recordOf(JSON.parse(body))?.headers,
        )?.response_code;
        return typeof code === "string" && code !== "0000";
      } catch {
        return body.trimStart().startsWith("<");
      }
    },
    ttlMs: TTL_MS,
  },

  plan(rinks, range) {
    const byKey = new Map<
      string,
      {
        instance: string;
        kind: SessionKind;
        sources: ActivenetConfig[];
        rinkIds: string[];
      }
    >();
    for (const kind of SESSION_KINDS)
      for (const rink of rinks) {
        const source = sourceOf(rink, kind);
        if (!source) continue;
        const key = `activenet:${source.instance}:${kind}`;
        const planned = byKey.get(key) ?? {
          instance: source.instance,
          kind,
          sources: [],
          rinkIds: [],
        };
        planned.sources.push(source);
        if (!planned.rinkIds.includes(rink.id)) planned.rinkIds.push(rink.id);
        byKey.set(key, planned);
      }
    const requests = [...byKey].map(([key, planned]) => {
      const { instance, kind, sources, rinkIds } = planned;
      const queries = new Set(sources.map((s) => s.query));
      if (queries.size > 1)
        throw new Error(`activenet: rinks of ${key} disagree on the query`);
      const [query] = queries;
      const body = {
        activity_search_pattern: {
          activity_select_param: 2,
          ...(query ? { activity_keyword: query } : {}),
          date_after: range.from,
          date_before: range.to,
          activity_category_ids: union(sources.map((s) => s.categories)),
          center_ids: union(sources.map((s) => s.centers)),
          site_ids: [],
          activity_type_ids: union(sources.map((s) => s.types)),
          season_ids: [],
          skills: [],
          days_of_week: null,
          open_spots: null,
          min_age: null,
          max_age: null,
          activity_id: null,
          for_map: false,
          time_after_str: "",
          time_before_str: "",
          geographic_area_ids: [],
          activity_department_ids: [],
          activity_other_category_ids: [],
          child_season_ids: [],
          instructor_ids: [],
          custom_price_from: "",
          custom_price_to: "",
        },
        activity_transfer_pattern: {},
      };
      return {
        key,
        adapter: "activenet",
        rinkIds,
        kinds: [kind],
        method: "POST",
        url: `${ORIGIN}/${instance}/rest/activities/list?locale=en-US`,
        body: JSON.stringify(body),
        headers: {
          "content-type": "application/json;charset=utf-8",
          accept: "application/json",
          page_info: pageInfo(1),
        },
        maxBytes: 1_000_000,
        until: range.to,
        ...(sources[0]?.seriesCalendar
          ? {
              seriesCalendar: {
                id: sources[0].seriesCalendar,
                activities: [] as number[],
              },
            }
          : {}),
      } satisfies SourceRequest;
    });
    // One search that asks the same of both kinds is sent once and read for both.
    const sent = new Map<string, SourceRequest>();
    for (const request of requests) {
      const same = `${request.url}\n${request.body}`;
      const first = sent.get(same);
      if (!first) {
        sent.set(same, request);
        continue;
      }
      first.key = `activenet:${instanceOf(first)}`;
      first.kinds.push(...request.kinds);
      first.rinkIds = [...new Set([...first.rinkIds, ...request.rinkIds])];
    }
    return [...sent.values()];
  },

  parse(rinks, body, pack, kinds) {
    const doc = docOf(body);
    const items = itemsOf(doc);
    const sessions: Session[] = kinds.includes("drop-in")
      ? meetings(doc.centers, items, rinks, pack)
      : [];
    for (const kind of kinds) {
      const candidates = rinks.filter((r) => sourceOf(r, kind));
      type Part = {
        item: Record<string, unknown>;
        title: string;
        role: "skater" | "goalie";
        rink: Rink;
        startsAt: number;
        endsAt: number;
        surface?: string;
        pair: string;
      };
      const parts: Part[] = [];
      for (const item of items) {
        const title = cleanTitle(item.name as string);
        const itemKind: SessionKind = STICK_PUCK.test(title)
          ? "stick-puck"
          : "drop-in";
        if (itemKind !== kind || (kind === "drop-in" && !DROP_IN.test(title)))
          continue;
        const labels = labelsOf(item).map(nameKey);
        let surface: string | undefined;
        const rink = candidates.find((r) => {
          const source = sourceOf(r, kind) as ActivenetConfig;
          if (labels.includes(nameKey(source.facility))) return true;
          const alias = labelsOf(item).find((label) =>
            source.aliases?.some((a) => nameKey(a) === nameKey(label)),
          );
          surface = alias === undefined ? undefined : cleanName(alias);
          return alias !== undefined;
        });
        if (!rink) continue;
        const source = sourceOf(rink, kind) as ActivenetConfig;
        // Multi-day programs are handled through their published calendar meetings.
        if (item.only_one_day === false || item.date_range_end) continue;
        const status = recordOf(item.urgent_message)?.status_description;
        if (typeof status === "string" && /^cancel/i.test(status.trim()))
          continue;
        const date = item.date_range_start;
        if (typeof date !== "string")
          throw new Error(`activenet: activity ${item.id} without a date`);
        const [from, to] = rangeOf(item.time_range);
        const startsAt = zonedEpoch(date, from, pack.timeZone);
        // A range that ends at or before its start ends the next day ("10:00 PM - 12:00 AM").
        const endsAt = zonedEpoch(
          to < from ? addDays(date, 1) : date,
          to,
          pack.timeZone,
        );
        if (startsAt === null || endsAt === null || endsAt <= startsAt) {
          logRejected(rink.id, String(item.id));
          continue;
        }
        const role = roleOf(title, REGISTRATION_ROLES) ?? "skater";
        const shared =
          role === "goalie" &&
          source.goalieSuffix &&
          title.endsWith(source.goalieSuffix)
            ? title.slice(0, -source.goalieSuffix.length)
            : title;
        parts.push({
          item,
          title,
          role,
          rink,
          startsAt,
          endsAt,
          ...(surface === undefined
            ? {}
            : { surface: rink.surfaces?.[surface] ?? surface }),
          pair: `${rink.id}|${startsAt}|${baseTitle(shared, REGISTRATION_ROLES)}`,
        });
      }
      const pairs = pairRoles(
        parts.map((p) => ({ pair: p.pair, role: p.role, item: p })),
      );
      for (const { skater: p, goalie } of pairs) {
        const c = classify(pack, kind, p.title);
        if (!c) continue;
        const spots = spotsOf(p.item);
        const goalies = goalie ? spotsOf(goalie.item) : undefined;
        sessions.push({
          rinkId: p.rink.id,
          ref: String(p.item.id),
          kind,
          startsAt: p.startsAt,
          endsAt: p.endsAt,
          ...(p.surface === undefined ? {} : { surface: p.surface }),
          ...(spots ? { spots } : {}),
          ...(goalies ? { goalies } : {}),
          ...c,
        });
      }
    }
    assertUniqueRefs(sessions);
    return sessions;
  },

  merge(bodies) {
    const last = JSON.parse(bodies.at(-1) ?? "null");
    const calendar = last?.body?.center_events;
    if (
      calendar !== undefined &&
      (!Array.isArray(calendar) || last.headers?.response_code !== "0000")
    )
      throw new Error("activenet: not a successful calendar");
    const docs = (calendar === undefined ? bodies : bodies.slice(0, -1)).map(
      docOf,
    );
    const seen = new Set<unknown>();
    const items = docs
      .flatMap((doc) => doc.items)
      .filter((item) => {
        const id = recordOf(item)?.id;
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    return JSON.stringify({
      headers: docs[0]?.headers,
      body: {
        activity_items: items,
        ...(calendar === undefined ? {} : { series_centers: calendar }),
      },
    });
  },

  next(request, body): SourceRequest | null {
    if (calendarRequest(request)) {
      const response = recordOf(JSON.parse(body));
      if (
        recordOf(response?.headers)?.response_code !== "0000" ||
        !Array.isArray(recordOf(response?.body)?.center_events)
      )
        throw new Error("activenet: not a successful calendar");
      return null;
    }
    const doc = docOf(body);
    const info = recordOf(doc.headers.page_info);
    if (!whole(info?.page_number) || !whole(info.total_page))
      throw new Error("activenet: no page_info");
    const current = pageOf(request);
    if (info.page_number !== current)
      throw new Error(
        `activenet: asked for page ${current}, got ${info.page_number}`,
      );
    const series = request.seriesCalendar;
    const activities = series
      ? [
          ...new Set([
            ...series.activities,
            ...itemsOf(doc).flatMap((item) => {
              const id = seriesId(item);
              return id === null ? [] : [id];
            }),
          ]),
        ]
      : [];
    if (current >= info.total_page) {
      if (!series || !activities.length) return null;
      const centers = JSON.parse(request.body ?? "null").activity_search_pattern
        .center_ids;
      return {
        ...request,
        url: `${ORIGIN}/${instanceOf(request)}${calendarPath}?locale=en-US`,
        headers: {
          "content-type": "application/json;charset=utf-8",
          accept: "application/json",
        },
        body: JSON.stringify({
          calendar_id: series.id,
          center_ids: centers,
          display_all: 1,
          search_start_time: "",
          search_end_time: "",
          facility_ids: [],
          activity_category_ids: [],
          activity_sub_category_ids: [],
          activity_ids: activities,
          activity_min_age: null,
          activity_max_age: null,
          event_type_ids: [],
        }),
      };
    }
    return {
      ...request,
      ...(series ? { seriesCalendar: { ...series, activities } } : {}),
      headers: { ...request.headers, page_info: pageInfo(current + 1) },
    };
  },
};
