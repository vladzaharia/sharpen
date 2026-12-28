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

/** Who has answered Out or Maybe. */
const notIn = (answers: ScreenProps["game"]["answers"]) =>
  new Set(
    answers.flatMap(({ personId, status }) =>
      status === "in" ? [] : [personId],
    ),
  );

/** The one count of who skates, for Next and for the game's page. */
export function skatersOf(
  places: readonly Spot[],
  answers: ScreenProps["game"]["answers"],
) {
  const away = notIn(answers);
  const seats = places.filter(
    ({ personId }) => personId && !away.has(personId),
  );
  return {
    forwards: seats.filter(({ slot }) => slotKind(slot) === "line").length,
    defenders: seats.filter(({ slot }) => slotKind(slot) === "pair").length,
  };
}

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
  // A place in a posted lineup is nobody's once its player is no longer in.
  const out = notIn(game.answers);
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
  const numbered = held.some(({ slot }) => isSkaterSlot(slot));
  const { forwards, defenders } = skatersOf(held, game.answers);
  const skaters = game.roster
    ? forwards + defenders
    : (game.fallbackLineup ?? []).filter(
        (id) => !goalies.includes(id) && !out.has(id),
      ).length;
  return {
    goalie: goalies[0] ? `${nameOf(goalies[0])} in goal` : NO_GOALIE,
    skaters:
      game.roster && !numbered
        ? `${plural(forwards, "forward")}, ${defenders} defense`
        : plural(skaters, "skater"),
  };
}

/** "Line 1 · Left wing". */
export function placeWords(slot: string) {
  const spot = rinkPositionForSlot(slot);
  return spot && spot !== "G"
    ? `${slotTitle(slot)}, ${rinkPositionName(spot).toLowerCase()}`
    : slotTitle(slot);
}
