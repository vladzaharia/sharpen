import type {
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

export function packOf(id: unknown): (typeof PACKS)[PackId] | undefined {
  const packId = packIdOf(id);
  return packId ? PACKS[packId] : undefined;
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
