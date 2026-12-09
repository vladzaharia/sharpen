import { excludedTitle } from "../exclude";
import { addDays, logRejected, zonedEpoch } from "../time";
import type { Adapter, Rink, Session } from "../types";

type Source = Extract<Rink["source"], { adapter: "bond" }>;
const sourceOf = (rink: Rink): Source | null =>
  rink.source.adapter === "bond" ? rink.source : null;

type Slot = {
  id?: number | string;
  title?: unknown;
  slotType?: unknown;
  startDate?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  spaceName?: unknown;
};

const CHUNK = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;

/** The `"slots":[…]` array of the server-rendered Next.js payload; throws when it is missing or unreadable. */
function slotsOf(html: string): Slot[] {
  const joined = [...html.matchAll(CHUNK)]
    .map((m) => JSON.parse(m[1] as string) as string)
    .join("");
  const at = joined.indexOf('"slots":[');
  if (at === -1) throw new Error("bond: no slots array");
  const open = at + '"slots":'.length;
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
      return slots as Slot[];
    }
  }
  throw new Error("bond: unterminated slots array");
}

export const bond: Adapter = {
  plan(rinks) {
    return rinks.flatMap((rink) => {
      const source = sourceOf(rink);
      return source
        ? [
            {
              key: `bond:${source.slug}`,
              rinkIds: [rink.id],
              method: "GET" as const,
              url: `https://schedule.bondsports.co/schedule/${source.slug}?layout=list`,
              maxBytes: 8_000_000,
            },
          ]
        : [];
    });
  },

  parse(rinks, body, pack) {
    const rink = rinks.find((r) => sourceOf(r));
    const sessions: Session[] = [];
    const slots = slotsOf(body);
    if (!rink) return sessions;
    for (const slot of slots) {
      const title = typeof slot.title === "string" ? slot.title : "";
      const lower = title.toLowerCase();
      if (!lower.includes("stick") || !lower.includes("puck")) continue;
      if (slot.slotType === "maintenance" || excludedTitle(title)) continue;
      const ref = String(slot.id);
      const date = String(slot.startDate).slice(0, 10);
      const startTime = String(slot.startTime);
      const endTime = String(slot.endTime);
      const startsAt = zonedEpoch(date, startTime, pack.timeZone);
      let endsAt = zonedEpoch(date, endTime, pack.timeZone);
      if (endsAt !== null && startsAt !== null && endsAt <= startsAt)
        endsAt = zonedEpoch(addDays(date, 1), endTime, pack.timeZone);
      if (startsAt === null || endsAt === null) {
        logRejected(rink.id, ref);
        continue;
      }
      sessions.push({
        rinkId: rink.id,
        ref,
        startsAt,
        endsAt,
        ...(typeof slot.spaceName === "string" && slot.spaceName.trim()
          ? {
              surface:
                rink.surfaces?.[slot.spaceName.trim()] ?? slot.spaceName.trim(),
            }
          : {}),
      });
    }
    return sessions;
  },
};
