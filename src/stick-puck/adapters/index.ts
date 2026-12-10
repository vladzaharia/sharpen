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

/** The bot page's lines about the booking systems, from the registry. */
export function botLines(): Record<
  "rinkSites" | "rinkHourly" | "rinkWaits",
  string
> {
  const all: AdapterDescriptor<string, { adapter: string }>[] =
    Object.values(ADAPTERS);
  const asked = all.filter((a) => a.botLine);
  return {
    rinkSites: list(all.map((a) => a.name)),
    rinkHourly: asked.length
      ? `, except ${asked.map((a) => `${a.name}, which it ${a.botLine}`).join("; ")}`
      : "",
    rinkWaits: asked.length
      ? `After an error from ${list(asked.map((a) => a.name))} it waits at least an hour before asking for ${asked.map((a) => a.botWait).join(", ")} again.`
      : "",
  };
}
