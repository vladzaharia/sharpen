import { classify } from "../groups";
import { rinkSource } from "../packs/index";
import {
  addDays,
  assertUniqueRefs,
  logRejected,
  splitLocal,
  zonedEpoch,
} from "../time";
import {
  type Rink,
  SESSION_KINDS,
  type Session,
  type SessionKind,
  type SourceRequest,
} from "../types";
import { cleanTitle } from "./title";
import { type AdapterDescriptor, hasOnly, REFRESH, recordOf } from "./types";

export type RectimesConfig = {
  adapter: "rectimes";
  facility: string;
  venueId: number;
};
const sourceOf = (rink: Rink, kind: SessionKind): RectimesConfig | null => {
  const source = rinkSource(rink, kind);
  return source?.adapter === "rectimes" ? source : null;
};
const STICK_PUCK = /\bstick\s*(?:&|and|n)\s*puck\b/i;
const DROP_IN = /\bdrop[- ]?in\b|\blunch hockey\b/i;

type Booking = {
  id: number | string;
  groupName?: unknown;
  venueId?: unknown;
  startTimeLocal?: unknown;
  endTimeLocal?: unknown;
  hiddenFromPublic?: unknown;
};

export const rectimes: AdapterDescriptor<"rectimes", RectimesConfig> = {
  id: "rectimes",
  name: "RecTimes",
  domains: ["rectimes.com"],
  hostsOf: () => ["api.rectimes.com"],
  refreshMs: REFRESH,
  reportsSpots: false,

  isConfig(value): value is RectimesConfig {
    const v = recordOf(value);
    return (
      v?.adapter === "rectimes" &&
      hasOnly(v, ["adapter", "facility", "venueId"]) &&
      typeof v.facility === "string" &&
      v.facility !== "" &&
      typeof v.venueId === "number" &&
      Number.isInteger(v.venueId)
    );
  },

  plan(rinks, range) {
    const byKey = new Map<string, SourceRequest & { venueIds: number[] }>();
    for (const rink of rinks)
      for (const kind of SESSION_KINDS) {
        const source = sourceOf(rink, kind);
        if (!source) continue;
        const key = `rectimes:${source.facility}`;
        const planned = byKey.get(key);
        if (planned) {
          if (!planned.rinkIds.includes(rink.id)) planned.rinkIds.push(rink.id);
          if (!planned.kinds.includes(kind)) planned.kinds.push(kind);
          if (!planned.venueIds.includes(source.venueId))
            planned.venueIds.push(source.venueId);
          continue;
        }
        byKey.set(key, {
          key,
          adapter: "rectimes",
          rinkIds: [rink.id],
          kinds: [kind],
          venueIds: [source.venueId],
          method: "POST",
          url: `https://api.rectimes.com/api/v1/facilities/${source.facility}/bookings/get_for_calendar`,
          headers: { "content-type": "application/json" },
          maxBytes: 2_000_000,
        });
      }
    return [...byKey.values()].map(({ venueIds, ...request }) => ({
      ...request,
      body: JSON.stringify({
        venueIds,
        startTimeLocal: `${range.from}T00:00:00Z`,
        endTimeLocal: `${addDays(range.to, 1)}T00:00:00Z`,
      }),
    }));
  },

  parse(rinks, body, pack, kinds) {
    const bookings = JSON.parse(body) as Booking[];
    if (!Array.isArray(bookings)) throw new Error("rectimes: not an array");
    const sessions: Session[] = [];
    for (const b of bookings) {
      const group =
        typeof b.groupName === "string" ? cleanTitle(b.groupName) : "";
      if (b.hiddenFromPublic === true) continue;
      for (const kind of kinds) {
        const rink = rinks.find(
          (r) => sourceOf(r, kind)?.venueId === b.venueId,
        );
        const source = rink && sourceOf(rink, kind);
        const facility = (source ? source.facility : "").replace(
          /[.*+?^${}()|[\]\\]/g,
          "\\$&",
        );
        const title = group.replace(new RegExp(`^${facility}\\s+`, "i"), "");
        // A title that is both is Stick and Puck, never two sessions with one ref.
        if (kind === "drop-in" && STICK_PUCK.test(title)) continue;
        if (!(kind === "drop-in" ? DROP_IN : STICK_PUCK).test(title)) continue;
        if (typeof b.venueId !== "number")
          throw new Error(`rectimes: bad venueId ${b.venueId}`);
        const c = classify(pack, kind, title);
        const [startDate, startTime] = splitLocal(b.startTimeLocal);
        const [endDate, endTime] = splitLocal(b.endTimeLocal);
        const startsAt = zonedEpoch(startDate, startTime, pack.timeZone);
        const endsAt = zonedEpoch(endDate, endTime, pack.timeZone);
        if (!rink || !c) continue;
        const ref = String(b.id);
        if (startsAt === null || endsAt === null || endsAt <= startsAt) {
          logRejected(rink.id, ref);
          continue;
        }
        sessions.push({ rinkId: rink.id, ref, kind, startsAt, endsAt, ...c });
      }
    }
    assertUniqueRefs(sessions);
    return sessions;
  },
};
