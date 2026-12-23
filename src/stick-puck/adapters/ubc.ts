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
import { cleanTitle } from "./title";
import { type AdapterDescriptor, hasOnly, REFRESH, recordOf } from "./types";

export type UbcConfig = { adapter: "ubc"; location: string };
const sourceOf = (rink: Rink, kind: SessionKind): UbcConfig | null => {
  const source = rinkSource(rink, kind);
  return source?.adapter === "ubc" ? source : null;
};
const STICK_PUCK = /\bstick\s*(?:&|and|n)\s*puck\b/i;
const DROP_IN = /\bhockey\b/i;
const LOCAL = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/;

const whole = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value);

/** A feed's local date and time ("2026-12-15 18:00:00"); throws on anything else. */
function localOf(value: unknown): [string, string] {
  const match = typeof value === "string" ? LOCAL.exec(value) : null;
  if (!match) throw new Error(`ubc: malformed local time ${value}`);
  return [match[1] as string, match[2] as string];
}

export const ubc: AdapterDescriptor<"ubc", UbcConfig> = {
  id: "ubc",
  name: "UBC Recreation",
  botLine: "asks every {every} for the spots left in each session",
  botWait: "that schedule",
  domains: ["recreation.ubc.ca"],
  hostsOf: () => ["recreation.ubc.ca"],
  refreshMs: REFRESH,
  reportsSpots: true,

  isConfig(value): value is UbcConfig {
    const v = recordOf(value);
    return (
      v?.adapter === "ubc" &&
      hasOnly(v, ["adapter", "location"]) &&
      typeof v.location === "string" &&
      v.location !== ""
    );
  },

  plan(rinks, range) {
    let planned: SourceRequest | undefined;
    for (const rink of rinks)
      for (const kind of SESSION_KINDS) {
        if (!sourceOf(rink, kind)) continue;
        if (!planned) {
          const params = new URLSearchParams({
            calendarname: "Ice",
            eventlocation: "Null",
            services: "Null",
            closuresonly: "N",
            teams: "",
            exclude: "",
            keywords: "",
            facilitytype: "",
            start: range.from,
            end: addDays(range.to, 1),
          });
          planned = {
            key: "ubc",
            adapter: "ubc",
            rinkIds: [],
            kinds: [],
            method: "GET",
            url: `https://recreation.ubc.ca/pm-feed/?${params}`,
            maxBytes: 2_000_000,
          };
        }
        if (!planned.rinkIds.includes(rink.id)) planned.rinkIds.push(rink.id);
        if (!planned.kinds.includes(kind)) planned.kinds.push(kind);
      }
    return planned ? [planned] : [];
  },

  parse(rinks, body, pack, kinds) {
    const events: unknown = JSON.parse(body);
    if (!Array.isArray(events)) throw new Error("ubc: not an array");
    const sessions: Session[] = [];
    for (const item of events) {
      const e = recordOf(item);
      if (!e || typeof e.title !== "string")
        throw new Error("ubc: event without a title");
      const title = cleanTitle(e.title)
        .replace(/\s*\|\s*reserve\s*$/i, "")
        .trim();
      const kind: SessionKind = STICK_PUCK.test(title)
        ? "stick-puck"
        : "drop-in";
      if (!kinds.includes(kind)) continue;
      if (kind === "drop-in" && !DROP_IN.test(title)) continue;
      const rink = rinks.find(
        (r) => sourceOf(r, kind)?.location === e.location,
      );
      if (!rink) continue;
      const c = classify(pack, kind, title);
      if (!c) continue;
      if (typeof e.eventId !== "string" && !whole(e.eventId))
        throw new Error("ubc: event without an id");
      const [startDate, startTime] = localOf(e.start);
      // An event id can repeat across occurrences: the start makes the ref one occurrence's own.
      const ref = `${e.eventId}-${startDate.replaceAll("-", "")}-${startTime.slice(0, 5).replace(":", "")}`;
      const [endDate, endTime] = localOf(e.end);
      const startsAt = zonedEpoch(startDate, startTime, pack.timeZone);
      const endsAt = zonedEpoch(endDate, endTime, pack.timeZone);
      if (startsAt === null || endsAt === null || endsAt <= startsAt) {
        logRejected(rink.id, ref);
        continue;
      }
      const { capacity, spacesBooked } = e;
      const surface = typeof e.facility === "string" ? e.facility.trim() : "";
      sessions.push({
        rinkId: rink.id,
        ref,
        kind,
        startsAt,
        endsAt,
        ...c,
        ...(surface ? { surface: rink.surfaces?.[surface] ?? surface } : {}),
        ...(whole(capacity) && capacity > 0 && whole(spacesBooked)
          ? {
              spots: {
                left: Math.min(Math.max(capacity - spacesBooked, 0), capacity),
                capacity,
              },
            }
          : {}),
      });
    }
    assertUniqueRefs(sessions);
    return sessions;
  },
};
