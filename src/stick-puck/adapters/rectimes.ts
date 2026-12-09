import { excludedTitle } from "../exclude";
import {
  addDays,
  assertUniqueRefs,
  logRejected,
  splitLocal,
  zonedEpoch,
} from "../time";
import type { Adapter, Rink, Session, SourceRequest } from "../types";

type Source = Extract<Rink["source"], { adapter: "rectimes" }>;
const sourceOf = (rink: Rink): Source | null =>
  rink.source.adapter === "rectimes" ? rink.source : null;

type Booking = {
  id: number | string;
  groupName?: unknown;
  venueId?: unknown;
  startTimeLocal?: unknown;
  endTimeLocal?: unknown;
  hiddenFromPublic?: unknown;
};

export const rectimes: Adapter = {
  plan(rinks, range) {
    const byKey = new Map<string, SourceRequest & { venueIds: number[] }>();
    for (const rink of rinks) {
      const source = sourceOf(rink);
      if (!source) continue;
      const key = `rectimes:${source.facility}`;
      const planned = byKey.get(key);
      if (planned) {
        planned.rinkIds.push(rink.id);
        planned.venueIds.push(source.venueId);
        continue;
      }
      byKey.set(key, {
        key,
        rinkIds: [rink.id],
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

  parse(rinks, body, pack) {
    const bookings = JSON.parse(body) as Booking[];
    if (!Array.isArray(bookings)) throw new Error("rectimes: not an array");
    const sessions: Session[] = [];
    for (const b of bookings) {
      const group = typeof b.groupName === "string" ? b.groupName : "";
      if (group.trim().toLowerCase() !== "stick & puck") continue;
      if (b.hiddenFromPublic === true || excludedTitle(group)) continue;
      if (typeof b.venueId !== "number")
        throw new Error(`rectimes: bad venueId ${b.venueId}`);
      const rink = rinks.find((r) => sourceOf(r)?.venueId === b.venueId);
      const [startDate, startTime] = splitLocal(b.startTimeLocal);
      const [endDate, endTime] = splitLocal(b.endTimeLocal);
      const startsAt = zonedEpoch(startDate, startTime, pack.timeZone);
      const endsAt = zonedEpoch(endDate, endTime, pack.timeZone);
      if (!rink) continue;
      const ref = String(b.id);
      if (startsAt === null || endsAt === null || endsAt <= startsAt) {
        logRejected(rink.id, ref);
        continue;
      }
      sessions.push({ rinkId: rink.id, ref, startsAt, endsAt });
    }
    assertUniqueRefs(sessions);
    return sessions;
  },
};
