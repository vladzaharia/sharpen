import { classify } from "../groups";
import { rinkSource } from "../packs/index";
import { addDays, assertUniqueRefs, logRejected, zonedEpoch } from "../time";
import {
  type Rink,
  SESSION_KINDS,
  type Session,
  type SessionKind,
  type SourceRequest,
} from "../types";

import { pairRoles, REGISTRATION_ROLES, roleOf } from "./pairing";
import { type AdapterDescriptor, hasOnly, REFRESH, recordOf } from "./types";

/**
 * One booking page of a PerfectMind (Xplor Recreation) site. `instance`: the host's label (`<instance>.perfectmind.com`); `site`, `widget`, `calendar`: the ids in the page's address.
 * Without `services` the whole calendar is read by date. With them, one request per service, with no date (the site answers about two weeks).
 * `location`: the place name the site gives this rink; absent, the rink takes every session of the calendar. `singleCalendar`: the page's address needs `singleCalendarWidget=true`.
 */
export type PerfectMindConfig = {
  adapter: "perfectmind";
  instance: string;
  site: number;
  widget: string;
  calendar: string;
  services?: { id: string; name: string }[];
  location?: string;
  singleCalendar?: true;
};

const sourceOf = (rink: Rink, kind: SessionKind): PerfectMindConfig | null => {
  const source = rinkSource(rink, kind);
  return source?.adapter === "perfectmind" ? source : null;
};

const DOMAIN = "perfectmind.com";
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** These sites list courses (one entry per occurrence) where the others list classes. */
const COURSE_INSTANCES: readonly string[] = ["nvrc"];
const STICK_PUCK = /\bstick\b.*\bpuck\b/i;
const DROP_IN = /\bhockey\b/i;
const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
/** "Fri, Dec 11th, 2026" */
const LONG_DATE =
  /^[A-Za-z]{3,9}, ([A-Za-z]{3}) (\d{1,2})(?:st|nd|rd|th), (\d{4})$/;
const CLOCK = /^(\d{1,2}):(\d{2}) (AM|PM)$/i;
/** A name's trailing "11:45am Thu", which only repeats the session's own start. */
const DAY_TIME = /\s+\d{1,2}(?::\d{2})?\s*[ap]m\s+[A-Za-z]{3,9}\s*$/i;
const SPOTS_LEFT = /^(\d+)\s+spots?\s+left$/i;
const FULL = /^full\b/i;
const ZONE = /\s*-\s*zone\s+\w+\s*$/i;

const whole = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value);
const positive = (value: unknown): value is number => whole(value) && value > 0;
const guid = (value: unknown): value is string =>
  typeof value === "string" && GUID.test(value);

const hostOf = (config: PerfectMindConfig) => `${config.instance}.${DOMAIN}`;
const pathOf = (config: PerfectMindConfig, tail: string) =>
  `https://${hostOf(config)}/${config.site}/Clients/${tail}`;

/** The page that opens a session for a calendar: the data request's `referer`. */
const pageOf = (config: PerfectMindConfig) =>
  `${pathOf(config, "BookMe4BookingPages/BookingCoursesPage")}?${new URLSearchParams(
    {
      calendarId: config.calendar,
      widgetId: config.widget,
      embed: "False",
    },
  )}${config.singleCalendar ? "&singleCalendarWidget=true" : ""}`;

type Doc = {
  list: unknown[];
  key: "classes" | "courses";
  nextKey?: unknown;
  classesMaxEndDateString?: unknown;
};
function docOf(body: string): Doc {
  const doc = recordOf(JSON.parse(body));
  const key =
    doc && Array.isArray(doc.classes)
      ? "classes"
      : doc && Array.isArray(doc.courses)
        ? "courses"
        : null;
  if (!doc || !key) throw new Error("perfectmind: no classes");
  return {
    list: doc[key] as unknown[],
    key,
    nextKey: doc.nextKey,
    classesMaxEndDateString: doc.classesMaxEndDateString,
  };
}

/** The last date (YYYY-MM-DD) a response says it lists, from `classesMaxEndDateString`; null when it says none or in a form not read. The sites write it as "20-Dec-2026 08:00 PM", "12/18/26 03:30 PM" or "23/12/2026 07:30 PM". */
export function listedThrough(body: string): string | null {
  const text = docOf(body).classesMaxEndDateString;
  if (typeof text !== "string") return null;
  const named = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})\b/.exec(text.trim());
  if (named) {
    const month = MONTHS.indexOf((named[2] as string).toLowerCase()) + 1;
    return month > 0
      ? isoDate(+(named[3] as string), month, +(named[1] as string))
      : null;
  }
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/.exec(text.trim());
  if (!slash) return null;
  const [a, b] = [+(slash[1] as string), +(slash[2] as string)];
  const long = (slash[3] as string).length === 4;
  const year = long ? +(slash[3] as string) : 2000 + +(slash[3] as string);
  // Two digits of year is month first; four is day first, unless only the other order is a date.
  if (long ? b > 12 || (a <= 12 && a === b) : false) return isoDate(year, a, b);
  return long ? isoDate(year, b, a) : isoDate(year, a, b);
}

function isoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The entry's local date: its occurrence date, else its long start date. */
function dateOf(entry: Record<string, unknown>): string {
  const occurrence = entry.OccurrenceDate;
  if (typeof occurrence === "string" && /^\d{8}$/.test(occurrence))
    return `${occurrence.slice(0, 4)}-${occurrence.slice(4, 6)}-${occurrence.slice(6)}`;
  const long =
    typeof entry.FormattedStartDate === "string"
      ? LONG_DATE.exec(entry.FormattedStartDate)
      : null;
  const month = long
    ? MONTHS.indexOf((long[1] as string).toLowerCase()) + 1
    : 0;
  if (!long || month === 0)
    throw new Error(`perfectmind: no date for ${entry.EventId}`);
  const date = isoDate(+(long[3] as string), month, +(long[2] as string));
  if (!date) throw new Error(`perfectmind: no date for ${entry.EventId}`);
  return date;
}

/** "03:45 PM" as "15:45:00". */
function clockOf(value: unknown): string {
  const match = typeof value === "string" ? CLOCK.exec(value.trim()) : null;
  const hour = match ? +(match[1] as string) : 0;
  if (!match || hour < 1 || hour > 12 || +(match[2] as string) > 59)
    throw new Error(`perfectmind: malformed time ${value}`);
  const h =
    (hour % 12) + ((match[3] as string).toUpperCase() === "PM" ? 12 : 0);
  return `${String(h).padStart(2, "0")}:${match[2]}:00`;
}

/** Spots from the site's text: "9 spots left" is 9, "Full" and "FULL - Waitlist Available" are none; blank and anything else say nothing. The site gives no capacity, so the capacity is what is left (a lower bound, never shown). */
function spotsOf(value: unknown): Session["spots"] {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  const left = SPOTS_LEFT.exec(text);
  if (left)
    return { left: +(left[1] as string), capacity: +(left[1] as string) };
  return FULL.test(text) ? { left: 0, capacity: 0 } : undefined;
}

type Entry = {
  record: Record<string, unknown>;
  title: string;
  location: string;
  facility: string;
  startsAt: number | null;
  endsAt: number | null;
  date: string;
  clock: string;
};

const expand = (rinks: Rink[], kind: SessionKind, location: string) =>
  rinks.find((r) => sourceOf(r, kind)?.location === location) ??
  rinks.find(
    (r) =>
      sourceOf(r, kind) !== null && sourceOf(r, kind)?.location === undefined,
  );

export const perfectmind: AdapterDescriptor<"perfectmind", PerfectMindConfig> =
  {
    id: "perfectmind",
    name: "PerfectMind",
    botLine: "asks every {every} for the spots left in each session",
    botWait: "that schedule",
    domains: [DOMAIN],
    hostsOf: (config) => [hostOf(config)],
    refreshMs: REFRESH,
    reportsSpots: true,
    maxPages: 4,

    isConfig(value): value is PerfectMindConfig {
      const v = recordOf(value);
      if (
        v?.adapter !== "perfectmind" ||
        !hasOnly(v, [
          "adapter",
          "instance",
          "site",
          "widget",
          "calendar",
          "services",
          "location",
          "singleCalendar",
        ])
      )
        return false;
      const services = v.services;
      return (
        typeof v.instance === "string" &&
        LABEL.test(v.instance) &&
        positive(v.site) &&
        guid(v.widget) &&
        guid(v.calendar) &&
        (services === undefined ||
          (Array.isArray(services) &&
            services.length > 0 &&
            services.every((s) => {
              const service = recordOf(s);
              return (
                service !== null &&
                hasOnly(service, ["id", "name"]) &&
                guid(service.id) &&
                typeof service.name === "string" &&
                service.name.trim() !== ""
              );
            }))) &&
        (v.location === undefined ||
          (typeof v.location === "string" && v.location !== "")) &&
        (v.singleCalendar === undefined || v.singleCalendar === true)
      );
    },

    handshake: {
      scope(request) {
        const calendar = new URLSearchParams(request.body).get("calendarId");
        if (!calendar) throw new Error("perfectmind: no calendar");
        return `perfectmind:${new URL(request.url).host.split(".")[0]}:${calendar}`;
      },
      request(request) {
        const page = request.headers?.referer;
        if (!page || new URL(page).host !== new URL(request.url).host)
          throw new Error("perfectmind: no booking page");
        return {
          key: `${request.key}:session`,
          adapter: request.adapter,
          rinkIds: request.rinkIds,
          kinds: request.kinds,
          method: "GET",
          url: page,
          maxBytes: 500_000,
        };
      },
      read(response) {
        for (const tag of response.body.match(/<input\b[^>]*>/gi) ?? []) {
          if (!/\bname="__RequestVerificationToken"/i.test(tag)) continue;
          const token = /\bvalue="([^"]+)"/i.exec(tag)?.[1];
          if (token) return { token };
        }
        throw new Error("perfectmind: no token");
      },
      apply(request, credential) {
        const token = credential.token ?? "";
        const form = new URLSearchParams(request.body);
        form.set("__RequestVerificationToken", token);
        return {
          ...request,
          body: form.toString(),
          headers: {
            ...request.headers,
            __RequestVerificationToken: token,
            RequestVerificationToken: token,
            cookie: credential.cookie,
          },
        };
      },
      expired(body) {
        try {
          JSON.parse(body);
          return false;
        } catch {
          return /^\s*</.test(body);
        }
      },
      ttlMs: 15 * 60_000,
    },

    plan(rinks, range) {
      const byKey = new Map<string, SourceRequest>();
      const add = (
        key: string,
        rink: Rink,
        kind: SessionKind,
        make: () => SourceRequest,
      ) => {
        const planned = byKey.get(key) ?? make();
        byKey.set(key, planned);
        if (!planned.rinkIds.includes(rink.id)) planned.rinkIds.push(rink.id);
        if (!planned.kinds.includes(kind)) planned.kinds.push(kind);
      };
      for (const rink of rinks)
        for (const kind of SESSION_KINDS) {
          const config = sourceOf(rink, kind);
          if (!config) continue;
          const calendarKey = `perfectmind:${config.instance}:${config.calendar}`;
          const request = (
            key: string,
            tail: string,
            fields: Record<string, string>,
          ): SourceRequest => ({
            key,
            adapter: "perfectmind",
            rinkIds: [],
            kinds: [],
            method: "POST",
            url: pathOf(config, tail),
            body: new URLSearchParams({
              calendarId: config.calendar,
              widgetId: config.widget,
              page: "0",
              ...fields,
            }).toString(),
            headers: {
              "content-type":
                "application/x-www-form-urlencoded; charset=UTF-8",
              accept: "application/json, text/javascript, */*; q=0.01",
              "x-requested-with": "XMLHttpRequest",
              origin: `https://${hostOf(config)}`,
              referer: pageOf(config),
            },
            maxBytes: 2_000_000,
            until: range.to,
          });
          if (!config.services) {
            add(calendarKey, rink, kind, () =>
              request(calendarKey, "BookMe4BookingPagesV2/ClassesV2", {
                dateString: range.from,
              }),
            );
            continue;
          }
          const courses = COURSE_INSTANCES.includes(config.instance);
          for (const service of config.services)
            add(`${calendarKey}:${service.id}`, rink, kind, () =>
              courses
                ? request(
                    `${calendarKey}:${service.id}`,
                    "BookMe4BookingPagesV2/CoursesV2",
                    {
                      bookingMode: "0",
                      "values[0][Name]": "Services",
                      "values[0][ValueKind]": "Program",
                      "values[0][Value]": service.id,
                    },
                  )
                : request(
                    `${calendarKey}:${service.id}`,
                    "BookMe4BookingPagesV2/ClassesV2",
                    {
                      "values[0][Name]": service.name,
                      "values[0][ValueKind]": "2",
                      "values[0][Value]": service.id,
                    },
                  ),
            );
        }
      return [...byKey.values()];
    },

    parse(rinks, body, pack, kinds) {
      const entries: Entry[] = [];
      for (const item of docOf(body).list) {
        const e = recordOf(item);
        if (
          !e ||
          typeof e.EventId !== "string" ||
          typeof e.EventName !== "string"
        )
          throw new Error("perfectmind: entry without an id or a name");
        entries.push({
          record: e,
          title: e.EventName.trim(),
          location: typeof e.Location === "string" ? e.Location.trim() : "",
          facility: typeof e.Facility === "string" ? e.Facility.trim() : "",
          startsAt: null,
          endsAt: null,
          date: "",
          clock: "",
        });
      }
      const sessions: Session[] = [];
      type Item = { entry: Entry; kind: SessionKind; rink: Rink; ref: string };
      const items: Item[] = [];
      for (const entry of entries) {
        const plain = entry.title.replace(DAY_TIME, "").trim();
        const kind: SessionKind = STICK_PUCK.test(plain)
          ? "stick-puck"
          : "drop-in";
        if (!kinds.includes(kind)) continue;
        if (kind === "drop-in" && !DROP_IN.test(plain)) continue;
        const rink = expand(rinks, kind, entry.location);
        if (!rink) continue;
        const e = entry.record;
        entry.date = dateOf(e);
        entry.clock = clockOf(e.FormattedStartTime);
        const ref = `${e.EventId}-${entry.date.replaceAll("-", "")}-${entry.clock.slice(0, 5).replace(":", "")}`;
        const endClock = clockOf(e.FormattedEndTime);
        // A session that ends at or before its start's clock ends the next day.
        const endDate =
          endClock <= entry.clock ? addDays(entry.date, 1) : entry.date;
        entry.startsAt = zonedEpoch(entry.date, entry.clock, pack.timeZone);
        entry.endsAt = zonedEpoch(endDate, endClock, pack.timeZone);
        if (
          entry.startsAt === null ||
          entry.endsAt === null ||
          entry.endsAt <= entry.startsAt
        ) {
          logRejected(rink.id, ref);
          continue;
        }
        items.push({ entry, kind, rink, ref });
      }

      for (const kind of kinds) {
        const ofKind = items.filter((i) => i.kind === kind);
        const pairKey = (i: Item) =>
          [
            i.rink.id,
            i.entry.facility.replace(ZONE, ""),
            i.entry.startsAt,
            i.entry.title
              .replace(DAY_TIME, "")
              .replace(REGISTRATION_ROLES.strip, " ")
              .replace(/\s+/g, " ")
              .trim()
              .toLowerCase(),
          ].join("|");
        const roled = ofKind.map((item) => ({
          pair: pairKey(item),
          role: roleOf(item.entry.title, REGISTRATION_ROLES),
          item,
        }));
        // A city that words the two entries differently ("… (full hockey equipment required)" and "… Goalie-no charge") still lists them on one sheet at one time: a goalie entry no title pairs joins the one skater entry of its own sheet and start.
        const sheetKey = (i: Item) =>
          `${i.rink.id}|${i.entry.facility}|${i.entry.startsAt}`;
        const skaters = roled.filter((r) => r.role !== "goalie");
        for (const goalie of roled) {
          if (goalie.role !== "goalie") continue;
          if (skaters.some((s) => s.pair === goalie.pair)) continue;
          const twins = skaters.filter(
            (s) => sheetKey(s.item) === sheetKey(goalie.item),
          );
          const [twin] = twins;
          if (twins.length === 1 && twin) goalie.pair = twin.pair;
        }
        for (const { skater, goalie } of pairRoles(roled)) {
          const { entry, rink, ref } = skater;
          const title = entry.title
            .replace(DAY_TIME, "")
            .replace(REGISTRATION_ROLES.strip, " ")
            .replace(/\s+/g, " ")
            .trim();
          const c = classify(pack, kind, title);
          if (!c) continue;
          const spots = spotsOf(entry.record.Spots);
          const goalies =
            kind === "drop-in" && goalie
              ? spotsOf(goalie.entry.record.Spots)
              : undefined;
          sessions.push({
            rinkId: rink.id,
            ref,
            kind,
            startsAt: entry.startsAt as number,
            endsAt: entry.endsAt as number,
            ...c,
            ...(entry.facility
              ? { surface: rink.surfaces?.[entry.facility] ?? entry.facility }
              : {}),
            ...(spots ? { spots } : {}),
            ...(goalies ? { goalies } : {}),
          });
        }
      }
      assertUniqueRefs(sessions);
      return sessions;
    },

    merge(bodies) {
      const docs = bodies.map(docOf);
      const key = (docs[0] as Doc).key;
      const seen = new Set<string>();
      const list = docs
        .flatMap((doc) => doc.list)
        .filter((item) => {
          const e = recordOf(item);
          const id = JSON.stringify([
            e?.EventId,
            e?.OccurrenceDate ?? e?.FormattedStartDate,
            e?.FormattedStartTime,
            e?.Facility,
          ]);
          if (seen.has(id)) return false;
          seen.add(id);
          return true;
        });
      const last = docs.at(-1) as Doc;
      const max = docs.findLast((d) => d.classesMaxEndDateString !== undefined);
      return JSON.stringify({
        [key]: list,
        ...(max
          ? { classesMaxEndDateString: max.classesMaxEndDateString }
          : {}),
        nextKey: last.nextKey ?? null,
      });
    },

    next(request, body) {
      const doc = docOf(body);
      const form = new URLSearchParams(request.body);
      const from = form.get("dateString");
      // A service's list is one request, whatever the site's `nextKey` says.
      if (from === null) return null;
      const { nextKey } = doc;
      if (nextKey === undefined || nextKey === null || nextKey === "")
        return null;
      if (typeof nextKey !== "string" || !DATE.test(nextKey))
        throw new Error("perfectmind: malformed nextKey");
      if (nextKey > (request.until ?? "")) return null;
      if (nextKey <= from)
        throw new Error("perfectmind: nextKey does not advance");
      form.set("dateString", nextKey);
      return { ...request, body: form.toString() };
    },
  };
