import { extraPacks, PACKS, rinkSource } from "../packs/index";
import {
  type DateRange,
  type Pack,
  SESSION_KINDS,
  type SessionKind,
  type SourceConfig as Source,
  type SourceRequest,
} from "../types";
import { activenet } from "./activenet";
import { bond } from "./bond";
import { daysmart } from "./daysmart";
import { perfectmind } from "./perfectmind";
import { rectimes } from "./rectimes";
import { showpass } from "./showpass";
import type { AdapterDescriptor } from "./types";
import { ubc } from "./ubc";

export { activenet, bond, daysmart, perfectmind, rectimes, showpass, ubc };

/** The one list of booking systems: a new one is a line here. */
export const ADAPTERS = {
  daysmart,
  rectimes,
  bond,
  ubc,
  showpass,
  perfectmind,
  activenet,
} as const;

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

export type AnyAdapter = AdapterDescriptor<string, { adapter: string }>;
/** Systems a test registered (`registerForTests`); empty in production. */
export const extraAdapters = new Map<string, AnyAdapter>();

/** The adapter of an id: a registered system, or one a test added. */
export const adapterOf = (id: string): AnyAdapter | undefined =>
  Object.hasOwn(ADAPTERS, id)
    ? (ADAPTERS as Record<string, AnyAdapter>)[id]
    : extraAdapters.get(id);

/** Every registered system, then those a test added. */
const allAdapters = (): AnyAdapter[] => [
  ...(Object.values(ADAPTERS) as AnyAdapter[]),
  ...extraAdapters.values(),
];

/** How long a source waits before it is asked again: the pack's own period, else its adapter's. */
export const refreshOf = (pack: Pack, source: Source) => {
  const adapter = adapterOf(source.adapter);
  if (!adapter) throw new Error(`unknown adapter ${source.adapter}`);
  const refresh = pack.refreshMs ?? adapter.refreshMs;
  return adapter.reportsSpots ? refresh.spots : refresh.plain;
};

/** The hosts each system of the pack's rinks goes to: adapter id to hosts, from every rink's source configs. */
export function packHosts(pack: Pack): Map<string, Set<string>> {
  const hosts = new Map<string, Set<string>>();
  for (const rink of pack.rinks)
    for (const kind of SESSION_KINDS) {
      const config = rinkSource(rink, kind);
      const adapter = config && adapterOf(config.adapter);
      if (!config || !adapter) continue;
      const set = hosts.get(adapter.id) ?? new Set<string>();
      for (const host of adapter.hostsOf(config)) set.add(host);
      hosts.set(adapter.id, set);
    }
  return hosts;
}

/** One request per key; rinks sharing a request are merged. With `wanted`, only those rinks and kinds are planned: a request that serves several rinks is planned while any is wanted and carries only the wanted ones; its key does not change. */
export function planPack(
  pack: Pack,
  range: DateRange,
  wanted?: (rinkId: string, kind: SessionKind) => boolean,
): SourceRequest[] {
  const byKey = new Map<string, SourceRequest>();
  for (const adapter of allAdapters()) {
    const rinks = pack.rinks.filter((r) =>
      SESSION_KINDS.some(
        (kind) =>
          rinkSource(r, kind)?.adapter === adapter.id &&
          (!wanted || wanted(r.id, kind)),
      ),
    );
    for (const asked of adapter.plan(rinks, range)) {
      const request = wanted
        ? {
            ...asked,
            rinkIds: asked.rinkIds.filter((id) =>
              SESSION_KINDS.some((kind) => wanted(id, kind)),
            ),
            kinds: asked.kinds.filter((kind) =>
              asked.rinkIds.some((id) => wanted(id, kind)),
            ),
          }
        : asked;
      if (wanted && !request.rinkIds.length) continue;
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

/** The bot page's lines about the booking systems that a registered pack's rinks use, from the registries. */
export function botLines(): Record<
  "rinkSites" | "rinkHourly" | "rinkWaits",
  string
> {
  const packs = [...Object.values(PACKS), ...extraPacks.values()] as Pack[];
  const used = new Set<string>();
  for (const pack of packs)
    for (const id of packHosts(pack).keys()) used.add(id);
  const all = allAdapters().filter((a) => used.has(a.id));
  const asked = all.filter((a) => a.botLine);
  const every = (a: (typeof all)[number]) => period(a.refreshMs.spots);
  /** The period the feed enforces for the system in each pack that uses it, grouped: "hour" or "hour in Seattle and every 6 hours in Vancouver". */
  const enforced = (a: (typeof all)[number]) => {
    const byPeriod = new Map<string, string[]>();
    for (const pack of packs) {
      const source = pack.rinks
        .flatMap((r) => SESSION_KINDS.map((kind) => rinkSource(r, kind)))
        .find((config) => config?.adapter === a.id);
      if (!source) continue;
      const words = period(refreshOf(pack, source));
      byPeriod.set(words, [...(byPeriod.get(words) ?? []), pack.name]);
    }
    const parts = [...byPeriod];
    return parts.length === 1
      ? (parts[0]?.[0] ?? "")
      : parts
          .map(([words, names]) => `${words} in ${list(names)}`)
          .join(" and every ");
  };
  return {
    rinkSites: list(all.map((a) => a.name)),
    rinkHourly: asked.length
      ? `, except ${asked
          .map(
            (a) =>
              `${a.name}, which it ${a.botLine?.replaceAll("{every}", enforced(a))}`,
          )
          .join("; ")}`
      : "",
    rinkWaits: [
      ...asked.map(
        (a) =>
          `After an error from ${a.name} it waits at least ${every(a) === "hour" ? "an hour" : every(a)} before asking for ${a.botWait} again.`,
      ),
      ...(Object.values(PACKS) as Pack[]).flatMap(({ name, refreshMs }) =>
        refreshMs
          ? [
              refreshMs.spots === refreshMs.plain
                ? `${name} schedules are read every ${period(refreshMs.plain)}.`
                : `${name} schedules are read every ${period(refreshMs.plain)}, and those that show spots every ${period(refreshMs.spots)}.`,
            ]
          : [],
      ),
    ].join(" "),
  };
}
