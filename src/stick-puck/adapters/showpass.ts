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

import { REGISTRATION_ROLES, roleOf } from "./pairing";
import { cleanTitle } from "./title";
import { type AdapterDescriptor, hasOnly, REFRESH, recordOf } from "./types";

/** `venue`: the venue's slug; `q`: the search text that finds its sessions of this kind. */
export type ShowpassConfig = { adapter: "showpass"; venue: string; q: string };
const sourceOf = (rink: Rink, kind: SessionKind): ShowpassConfig | null => {
  const source = rinkSource(rink, kind);
  return source?.adapter === "showpass" ? source : null;
};
const HOST = "www.showpass.com";
const STICK_PUCK = /\bstick\s*(?:&|and|n)\s*puck\b/i;
const DROP_IN = /\bdrop[- ]?in\s+hockey\b/i;
const LOCAL = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:[+-]\d{2}:\d{2}|Z)$/;
const SHEET = /\s+-\s+(arena\s+\d+)\s*$/i;

const whole = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value);

type Doc = { results: unknown[]; next?: unknown };
const docOf = (body: string): Doc => {
  const doc = recordOf(JSON.parse(body));
  if (!doc || !Array.isArray(doc.results))
    throw new Error("showpass: no results array");
  return doc as Doc;
};

/** Skater and goalie lists that are full: every ticket type of a role is marked sold out. A type's `inventory` is its total (a sold-out type still reports it), so no count of spots left is known and none is claimed. */
function fullOf(tickets: unknown[]): {
  spots?: Session["spots"];
  goalies?: Session["spots"];
} {
  const roles = {
    skater: { capacity: 0, full: true, types: 0 },
    goalie: { capacity: 0, full: true, types: 0 },
  };
  for (const item of tickets) {
    const t = recordOf(item);
    if (!t || typeof t.name !== "string") return {};
    const role =
      roles[roleOf(cleanTitle(t.name), REGISTRATION_ROLES) ?? "skater"];
    role.types++;
    role.full &&= t.sold_out === true && whole(t.inventory);
    if (whole(t.inventory)) role.capacity += t.inventory;
  }
  const spots = (role: (typeof roles)["skater"]) =>
    role.types > 0 && role.full && role.capacity > 0
      ? { left: 0, capacity: role.capacity }
      : undefined;
  const skater = spots(roles.skater);
  const goalie = spots(roles.goalie);
  return {
    ...(skater ? { spots: skater } : {}),
    ...(goalie ? { goalies: goalie } : {}),
  };
}

export const showpass: AdapterDescriptor<"showpass", ShowpassConfig> = {
  id: "showpass",
  name: "Showpass",
  domains: ["showpass.com"],
  hostsOf: () => [HOST],
  refreshMs: REFRESH,
  reportsSpots: false,
  maxPages: 4,

  isConfig(value): value is ShowpassConfig {
    const v = recordOf(value);
    return (
      v?.adapter === "showpass" &&
      hasOnly(v, ["adapter", "venue", "q"]) &&
      typeof v.venue === "string" &&
      v.venue !== "" &&
      typeof v.q === "string" &&
      v.q !== ""
    );
  },

  plan(rinks, range) {
    const byKey = new Map<string, SourceRequest>();
    for (const rink of rinks)
      for (const kind of SESSION_KINDS) {
        const source = sourceOf(rink, kind);
        if (!source) continue;
        const key = `showpass:${source.q}`;
        const planned = byKey.get(key);
        if (planned) {
          if (!planned.rinkIds.includes(rink.id)) planned.rinkIds.push(rink.id);
          if (!planned.kinds.includes(kind)) planned.kinds.push(kind);
          continue;
        }
        const params = new URLSearchParams({
          q: source.q,
          starts_on__gte: `${range.from}T00:00:00Z`,
          starts_on__lte: `${addDays(range.to, 1)}T08:00:00Z`,
          page_size: "50",
          ordering: "starts_on",
        });
        byKey.set(key, {
          key,
          adapter: "showpass",
          rinkIds: [rink.id],
          kinds: [kind],
          method: "GET",
          url: `https://${HOST}/api/public/events/?${params}`,
          maxBytes: 2_000_000,
        });
      }
    return [...byKey.values()];
  },

  parse(rinks, body, pack, kinds) {
    const sessions: Session[] = [];
    for (const item of docOf(body).results) {
      const e = recordOf(item);
      const venue = recordOf(e?.venue);
      if (!e || typeof e.name !== "string" || typeof venue?.slug !== "string")
        throw new Error("showpass: event without a name or venue");
      if (typeof e.status === "string" && e.status !== "sp_event_active")
        continue;
      const name = cleanTitle(e.name);
      const sheet = SHEET.exec(name);
      const title = name.replace(SHEET, "").trim();
      const kind: SessionKind = STICK_PUCK.test(title)
        ? "stick-puck"
        : "drop-in";
      if (!kinds.includes(kind)) continue;
      if (kind === "drop-in" && !DROP_IN.test(title)) continue;
      const rink = rinks.find((r) => sourceOf(r, kind)?.venue === venue.slug);
      if (!rink) continue;
      const c = classify(pack, kind, title);
      if (!c) continue;
      if (!whole(e.id)) throw new Error("showpass: event without an id");
      const ref = String(e.id);
      const local =
        typeof e.local_starts_on === "string"
          ? LOCAL.exec(e.local_starts_on)
          : null;
      if (!local || !whole(e.duration_seconds) || e.duration_seconds <= 0)
        throw new Error(`showpass: event ${ref} without start or duration`);
      // The wall clock is the truth: the offset and the UTC fields follow a daylight-time offset in winter.
      const startsAt = zonedEpoch(
        local[1] as string,
        local[2] as string,
        pack.timeZone,
      );
      if (startsAt === null) {
        logRejected(rink.id, ref);
        continue;
      }
      const surface = sheet?.[1]?.trim();
      sessions.push({
        rinkId: rink.id,
        ref,
        kind,
        startsAt,
        endsAt: startsAt + e.duration_seconds,
        ...c,
        ...(surface ? { surface: rink.surfaces?.[surface] ?? surface } : {}),
        ...(Array.isArray(e.ticket_types) ? fullOf(e.ticket_types) : {}),
      });
    }
    assertUniqueRefs(sessions);
    return sessions;
  },

  merge(bodies) {
    const docs = bodies.map(docOf);
    const seen = new Set<unknown>();
    const results = docs
      .flatMap((doc) => doc.results)
      .filter((item) => {
        const id = recordOf(item)?.id;
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    return JSON.stringify({ ...docs[0], results, next: null });
  },

  next(request, body) {
    const { next } = docOf(body);
    if (next === null) return null;
    if (typeof next !== "string") throw new Error("showpass: no next");
    const url = new URL(next);
    if (url.protocol !== "https:" || url.host !== new URL(request.url).host)
      throw new Error("showpass: next leaves the host");
    return { ...request, url: url.toString() };
  },
};
