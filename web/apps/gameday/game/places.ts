import { slotKind, slotTitle } from "../../../../src/team/lineup-slots";
import { rinkPositionForSlot } from "../../../brand";
import { rinkPositionName } from "../../../brand/rink";
import type { ScreenProps } from "../frame";
import { effectiveLineup } from "../lineup-model";

export type Spot = { slot: string; personId: string | null };

/** The lineup as the team knows it. A move under review changes the working rink, never
 * the published places. A withdrawn player no longer holds a seat on an upcoming game. */
export function announced({
  game,
  ops,
}: Pick<ScreenProps, "game" | "ops">): Spot[] {
  const { roster, information } = game;
  const published = roster?.state === "published" && roster.published;
  if (!published)
    return effectiveLineup(game, ops).groups.flatMap((group) =>
      group.rows.map(({ slot, personId }) => ({ slot, personId })),
    );
  const seated =
    game.status === "scheduled" && information && new Set(information.seated);
  return [
    ...published.slots.map(({ slot, personId }) => ({
      slot,
      personId: seated && !seated.has(personId) ? null : personId,
    })),
    ...(published.open ?? []).map((slot) => ({ slot, personId: null })),
  ];
}

export const skatersOf = (places: readonly Spot[]) =>
  places.filter(({ slot, personId }) => {
    const kind = slotKind(slot);
    return personId && (kind === "line" || kind === "pair");
  }).length;

/** "Line 1 · Left wing". */
export function placeWords(slot: string) {
  const spot = rinkPositionForSlot(slot);
  return spot && spot !== "G"
    ? `${slotTitle(slot)} · ${rinkPositionName(spot)}`
    : slotTitle(slot);
}
