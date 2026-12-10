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

export { SEATTLE };

export const PACKS = { seattle: SEATTLE } satisfies Record<string, Pack>;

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
