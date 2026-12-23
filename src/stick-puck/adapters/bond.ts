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

export type BondConfig = { adapter: "bond"; slug: string };
const sourceOf = (rink: Rink, kind: SessionKind): BondConfig | null => {
  const source = rinkSource(rink, kind);
  return source?.adapter === "bond" ? source : null;
};
const DROP_IN = /^\W*drop[- ]?in\b/i;
const BOND_DROP_IN_SPORT = 10;

/** Keep a single unambiguous posting separate from the program name.
 * Other parentheticals can describe age, half ice or a different time. */
function postedRooms(title: string) {
  const tags = title.match(/\(LR\b[^)]*\)/gi);
  if (tags?.length !== 1) return;
  const match = /^\(LR\s+([1-9]\d?)(?:\s*&\s*([1-9]\d?))?\s*\)$/i.exec(
    tags[0] ?? "",
  );
  if (!match || match[1] === match[2]) return;
  return match[2] ? `${match[1]} & ${match[2]}` : match[1];
}

type Slot = {
  id?: number | string;
  title?: unknown;
  slotType?: unknown;
  startDate?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  spaceName?: unknown;
  sportIds?: unknown;
};

const CHUNK = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;

/** The array opening at `open` in the payload; throws when it is unterminated or not an array. */
function arrayAt(joined: string, open: number): { slots: Slot[]; end: number } {
  let depth = 0;
  let inString = false;
  for (let i = open; i < joined.length; i++) {
    const c = joined[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "[") depth++;
    else if (c === "]" && --depth === 0) {
      const slots: unknown = JSON.parse(joined.slice(open, i + 1));
      if (!Array.isArray(slots)) throw new Error("bond: slots is not an array");
      return { slots: slots as Slot[], end: i };
    }
  }
  throw new Error("bond: unterminated slots array");
}

/** The longest `"slots":[…]` array of the server-rendered Next.js payload; throws when there is none or all are empty. */
function slotsOf(html: string): Slot[] {
  const joined = [...html.matchAll(CHUNK)]
    .map((m) => JSON.parse(m[1] as string) as string)
    .join("");
  const key = '"slots":';
  let longest: Slot[] | null = null;
  for (
    let at = joined.indexOf(`${key}[`);
    at !== -1;
    at = joined.indexOf(`${key}[`, at + 1)
  ) {
    const { slots, end } = arrayAt(joined, at + key.length);
    if (!longest || slots.length > longest.length) longest = slots;
    at = end;
  }
  if (!longest) throw new Error("bond: no slots array");
  if (longest.length === 0) throw new Error("bond: empty slots array");
  return longest;
}

export const bond: AdapterDescriptor<"bond", BondConfig> = {
  id: "bond",
  name: "Bond Sports",
  domains: ["bondsports.co"],
  hostsOf: () => ["schedule.bondsports.co"],
  refreshMs: REFRESH,
  reportsSpots: false,

  isConfig(value): value is BondConfig {
    const v = recordOf(value);
    return (
      v?.adapter === "bond" &&
      hasOnly(v, ["adapter", "slug"]) &&
      typeof v.slug === "string" &&
      v.slug !== ""
    );
  },

  plan(rinks) {
    const byKey = new Map<string, SourceRequest>();
    for (const rink of rinks)
      for (const kind of SESSION_KINDS) {
        const source = sourceOf(rink, kind);
        if (!source) continue;
        const key = `bond:${source.slug}`;
        const planned = byKey.get(key);
        if (planned) {
          if (!planned.kinds.includes(kind)) planned.kinds.push(kind);
          continue;
        }
        byKey.set(key, {
          key,
          adapter: "bond",
          rinkIds: [rink.id],
          kinds: [kind],
          method: "GET",
          url: `https://schedule.bondsports.co/schedule/${source.slug}?layout=list`,
          maxBytes: 8_000_000,
        });
      }
    return [...byKey.values()];
  },

  parse(rinks, body, pack, kinds) {
    const rink = rinks.find((r) => SESSION_KINDS.some((k) => sourceOf(r, k)));
    const sessions: Session[] = [];
    const slots = slotsOf(body);
    if (!rink) return sessions;
    for (const slot of slots) {
      const raw = typeof slot.title === "string" ? cleanTitle(slot.title) : "";
      const lower = raw.toLowerCase();
      if (slot.slotType === "maintenance") continue;
      const kind: SessionKind | undefined =
        kinds.includes("stick-puck") &&
        lower.includes("stick") &&
        lower.includes("puck")
          ? "stick-puck"
          : kinds.includes("drop-in") &&
              DROP_IN.test(raw) &&
              Array.isArray(slot.sportIds) &&
              slot.sportIds.includes(BOND_DROP_IN_SPORT)
            ? "drop-in"
            : undefined;
      if (!kind || !sourceOf(rink, kind)) continue;
      const title = raw
        .replace(/^[^\p{L}\p{N}]+/u, "")
        .replace(/\(LR[^)]*\)/gi, "")
        .replace(/\s*-\s*pay at desk\b/i, "")
        .trim();
      const c = classify(pack, kind, kind === "drop-in" ? title : raw);
      if (!c) continue;
      const ref = String(slot.id);
      if (
        typeof slot.startDate !== "string" ||
        typeof slot.startTime !== "string" ||
        typeof slot.endTime !== "string"
      )
        throw new Error(`bond: slot ${ref} without start or end`);
      const date = slot.startDate.slice(0, 10);
      const { startTime, endTime } = slot;
      const startsAt = zonedEpoch(date, startTime, pack.timeZone);
      let endsAt = zonedEpoch(date, endTime, pack.timeZone);
      if (endsAt !== null && startsAt !== null && endsAt <= startsAt)
        endsAt = zonedEpoch(addDays(date, 1), endTime, pack.timeZone);
      if (startsAt === null || endsAt === null) {
        logRejected(rink.id, ref);
        continue;
      }
      const lockerRooms = postedRooms(raw);
      sessions.push({
        rinkId: rink.id,
        ref,
        kind,
        startsAt,
        endsAt,
        ...c,
        ...(lockerRooms && { lockerRooms }),
        ...(typeof slot.spaceName === "string" && slot.spaceName.trim()
          ? {
              surface:
                rink.surfaces?.[slot.spaceName.trim()] ?? slot.spaceName.trim(),
            }
          : {}),
      });
    }
    assertUniqueRefs(sessions);
    return sessions;
  },
};
