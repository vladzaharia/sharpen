import { rinkSource } from "../packs/index";
import {
  type Adapter,
  type DateRange,
  type Pack,
  SESSION_KINDS,
  type SourceConfig,
  type SourceRequest,
} from "../types";
import { bond } from "./bond";
import { daysmart } from "./daysmart";
import { rectimes } from "./rectimes";

export { bond, daysmart, rectimes };

export const ADAPTERS: Record<SourceConfig["adapter"], Adapter> = {
  daysmart,
  rectimes,
  bond,
};

/** One request per key; rinks sharing a request are merged. */
export function planPack(pack: Pack, range: DateRange): SourceRequest[] {
  const byKey = new Map<string, SourceRequest>();
  for (const [name, adapter] of Object.entries(ADAPTERS)) {
    const rinks = pack.rinks.filter((r) =>
      SESSION_KINDS.some((kind) => rinkSource(r, kind)?.adapter === name),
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
