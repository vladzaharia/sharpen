import type {
  Follow,
  Pack,
  PackGroup,
  Rink,
  SessionKind,
  SourceConfig,
} from "../types";
import { SESSION_KINDS } from "../types";
import { SEATTLE } from "./seattle";
import { VANCOUVER } from "./vancouver";

export { SEATTLE, VANCOUVER };

export const PACKS = {
  seattle: SEATTLE,
  vancouver: VANCOUVER,
} satisfies Record<string, Pack>;

/** A registered pack's id, derived from the registry. */
export type PackId = keyof typeof PACKS;

/** The one narrowing of stored or external input to a pack id. */
export function packIdOf(id: unknown): PackId | undefined {
  return typeof id === "string" && Object.hasOwn(PACKS, id)
    ? (id as PackId)
    : undefined;
}

/** Packs a test registered (`registerForTests`); empty in production, and never offered as an area. */
export const extraPacks = new Map<string, Pack>();

export function packOf(id: unknown): (typeof PACKS)[PackId] | undefined {
  const packId = packIdOf(id);
  if (packId) return PACKS[packId];
  // Production types stay Seattle's; only a test registers another pack.
  return typeof id === "string"
    ? (extraPacks.get(id) as (typeof PACKS)[PackId] | undefined)
    : undefined;
}

/** The pack's own number, lowered by the environment: `"450"` caps every pack, `"vancouver=200,*=450"` caps the named pack and, with `*`, the rest. An unreadable value or entry is ignored. */
export const packBudget = (pack: Pack, value: unknown): number => {
  const text = String(value ?? "").trim();
  const number = (n: string) => (/^\d+$/.test(n) ? Number(n) : undefined);
  let cap: number | undefined;
  if (number(text) !== undefined) cap = number(text);
  else {
    let rest: number | undefined;
    for (const entry of text.split(",")) {
      const at = entry.indexOf("=");
      const n = number(entry.slice(at + 1).trim());
      if (at < 0 || n === undefined) continue;
      const id = entry.slice(0, at).trim();
      // A name given twice keeps the lower value.
      if (id === pack.id) cap = Math.min(cap ?? n, n);
      else if (id === "*") rest = Math.min(rest ?? n, n);
    }
    cap ??= rest;
  }
  return Math.min(pack.dailyBudget, cap ?? pack.dailyBudget);
};

/** Requests a day the pack may send to the host; undefined means no cap. */
export const hostCap = (pack: Pack, host: string): number | undefined => {
  const own = pack.hostDaily?.hosts;
  return own && Object.hasOwn(own, host) ? own[host] : pack.hostDaily?.default;
};

/** The largest host cap of the pack, if it has any. */
const largestHostCap = (pack: Pack): number | undefined => {
  const caps = [
    pack.hostDaily?.default,
    ...Object.values(pack.hostDaily?.hosts ?? {}),
  ].filter((n): n is number => n !== undefined);
  return caps.length ? Math.max(...caps) : undefined;
};

/** The bot page's daily limits for rink schedules, from the numbers the feed enforces. A per-site limit is stated for the packs that have one: for all of them as one number, else by pack name. */
export const rinkLimits = (env: { RINK_DAILY_BUDGET?: unknown }): string => {
  const packs = Object.values(PACKS) as Pack[];
  const budgets = packs.map((p) => packBudget(p, env.RINK_DAILY_BUDGET));
  const capped = packs.flatMap((pack) => {
    const cap = largestHostCap(pack);
    return cap === undefined ? [] : [{ pack, cap }];
  });
  const fmt = (n: number) => n.toLocaleString("en-US");
  const count = (n: number) => `${fmt(n)} ${n === 1 ? "request" : "requests"}`;
  const parts = packs.map((p, i) =>
    i === 0
      ? `${count(budgets[i] ?? 0)} for ${p.name} rink schedule sites`
      : `${fmt(budgets[i] ?? 0)} for ${p.name}`,
  );
  const budget = budgets.every((n) => n === budgets[0])
    ? `${count(budgets[0] ?? 0)} for ice rink schedule sites in each city`
    : parts.length > 1
      ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
      : (parts[0] ?? "");
  if (capped.length === 0) return budget;
  if (capped.length === packs.length)
    return `${budget}, and at most ${fmt(Math.max(...capped.map((c) => c.cap)))} to any one site`;
  return `${budget}, and at most ${capped
    .map((c) => `${fmt(c.cap)} to any one ${c.pack.name} site`)
    .join(" and ")}`;
};

/** The rink's source for a kind; undefined when it lists none. */
export const rinkSource = (
  rink: Rink,
  kind: SessionKind,
): SourceConfig | undefined => (kind === "drop-in" ? rink.dropIn : rink.source);

/** The kinds a rink lists, in SESSION_KINDS order. */
export const rinkKinds = (rink: Rink): SessionKind[] =>
  SESSION_KINDS.filter((kind) => rinkSource(rink, kind));

/** A pack group's key: the switch's stored form. */
export const groupKey = (group: PackGroup) => `${group.kind}:${group.group}`;

/** What a pack calls a group of a kind; none for a name carried by the session or a group it does not declare. */
export const groupWords = (
  pack: Pack,
  kind: SessionKind,
  group: string,
): string | undefined =>
  pack.groups.find((g) => g.kind === kind && g.group === group)?.name;

/** An area with at most this many rinks starts with all followed; a larger one with none. */
export const SMALL_AREA_RINKS = 10;

/** What a server follows when it has just chosen the area. */
export const defaultFollow = (pack: Pack | undefined): Follow => ({
  all: !!pack && pack.rinks.length <= SMALL_AREA_RINKS,
  regions: [],
  rinks: [],
});

/** The one derivation of the rinks a server follows, in pack order. Ids the pack does not have follow nothing. */
export const followedRinks = (
  pack: Pack,
  settings: { follow: Follow },
): Rink[] => {
  const { all, regions, rinks } = settings.follow;
  return pack.rinks.filter(
    (rink) =>
      all ||
      rinks.includes(rink.id) ||
      (rink.region !== undefined && regions.includes(rink.region)),
  );
};
