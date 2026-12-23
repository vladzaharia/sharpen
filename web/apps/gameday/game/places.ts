import { NO_GOALIE } from "../../../../src/copy";
import {
  isSkaterSlot,
  slotKind,
  slotTitle,
} from "../../../../src/team/lineup-slots";
import { rinkPositionForSlot } from "../../../brand";
import { rinkPositionName } from "../../../brand/rink";
import { plural } from "../../../team/format";
import { firstName } from "../day/words";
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

/** "Dee in goal" and how many skate, by their places where the lineup has them. */
export function benchWords(
  game: Pick<
    ScreenProps["game"],
    "people" | "roster" | "fallbackLineup" | "fallbackGoalies" | "answers"
  >,
  places: readonly Spot[],
) {
  const nameOf = (id: string) => {
    const name = game.people.find((person) => person.id === id)?.name;
    return name ? firstName(name) : "Player";
  };
  // A place in a posted lineup is nobody's once its player is out.
  const out = new Set(
    game.answers.flatMap(({ personId, status }) =>
      status === "out" ? [personId] : [],
    ),
  );
  const held = game.roster
    ? places.flatMap(({ slot, personId }) =>
        personId && !out.has(personId) ? [{ slot, personId }] : [],
      )
    : [];
  const goalies = game.roster
    ? held.flatMap(({ slot, personId }) =>
        slotKind(slot) === "goal" ? [personId] : [],
      )
    : (game.fallbackGoalies ?? []).filter((id) => !out.has(id));
  const count = (kind: string) =>
    held.filter(({ slot }) => slotKind(slot) === kind).length;
  const numbered = held.some(({ slot }) => isSkaterSlot(slot));
  const skaters = game.roster
    ? skatersOf(held)
    : (game.fallbackLineup ?? []).filter(
        (id) => !goalies.includes(id) && !out.has(id),
      ).length;
  return {
    goalie: goalies[0] ? `${nameOf(goalies[0])} in goal` : NO_GOALIE,
    skaters:
      game.roster && !numbered
        ? `${plural(count("line"), "forward")}, ${count("pair")} defense`
        : plural(skaters, "skater"),
  };
}

/** "Line 1 · Left wing". */
export function placeWords(slot: string) {
  const spot = rinkPositionForSlot(slot);
  return spot && spot !== "G"
    ? `${slotTitle(slot)} · ${rinkPositionName(spot)}`
    : slotTitle(slot);
}
