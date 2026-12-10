import { rinkSource } from "../packs/index";
import {
  type DateRange,
  type Pack,
  SESSION_KINDS,
  type SourceRequest,
} from "../types";
import { bond } from "./bond";
import { daysmart } from "./daysmart";
import { rectimes } from "./rectimes";
import type { AdapterDescriptor } from "./types";

export { bond, daysmart, rectimes };

/** The one list of booking systems: a new one is a line here. */
export const ADAPTERS = { daysmart, rectimes, bond } as const;

export type AdapterId = keyof typeof ADAPTERS;
/** The source configs of every registered system. */
export type SourceConfig = {
  [Id in AdapterId]: (typeof ADAPTERS)[Id] extends AdapterDescriptor<
    Id,
    infer C
  >
    ? C
    : never;
}[AdapterId];

/** One request per key; rinks sharing a request are merged. */
export function planPack(pack: Pack, range: DateRange): SourceRequest[] {
  const byKey = new Map<string, SourceRequest>();
  for (const adapter of Object.values(ADAPTERS)) {
    const rinks = pack.rinks.filter((r) =>
      SESSION_KINDS.some((kind) => rinkSource(r, kind)?.adapter === adapter.id),
    );
    for (const request of adapter.plan(rinks, range)) {
      const planned = byKey.get(request.key);
      if (planned) {
        for (const id of request.rinkIds)
          if (!planned.rinkIds.includes(id)) planned.rinkIds.push(id);
        for (const kind of request.kinds)
          if (!planned.kinds.includes(kind)) planned.kinds.push(kind);
      } else byKey.set(request.key, request);
    }
  }
  return [...byKey.values()];
}

const list = (items: string[]) =>
  items.length > 1
    ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`
    : (items[0] ?? "");

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** A refresh period in words: "hour", "6 hours", "15 minutes". */
const period = (ms: number) => {
  const [unit, size] =
    ms % HOUR_MS === 0 ? ["hour", HOUR_MS] : ["minute", MINUTE_MS];
  const n = ms / (size as number);
  return n === 1 ? (unit as string) : `${n} ${unit}s`;
};

/** The bot page's lines about the booking systems, from the registry. */
export function botLines(): Record<
  "rinkSites" | "rinkHourly" | "rinkWaits",
  string
> {
  const all: AdapterDescriptor<string, { adapter: string }>[] =
    Object.values(ADAPTERS);
  const asked = all.filter((a) => a.botLine);
  const every = (a: (typeof all)[number]) => period(a.refreshMs.spots);
  return {
    rinkSites: list(all.map((a) => a.name)),
    rinkHourly: asked.length
      ? `, except ${asked
          .map(
            (a) =>
              `${a.name}, which it ${a.botLine?.replaceAll("{every}", every(a))}`,
          )
          .join("; ")}`
      : "",
    rinkWaits: asked
      .map(
        (a) =>
          `After an error from ${a.name} it waits at least ${every(a) === "hour" ? "an hour" : every(a)} before asking for ${a.botWait} again.`,
      )
      .join(" "),
  };
}
