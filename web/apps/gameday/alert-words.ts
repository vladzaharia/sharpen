import { sheetDiffersTitle } from "../../../src/copy";
import type { NeedSign } from "./alerts-model";
import { slotTitle } from "./lineup-model";
import type { Game } from "./ops";

type LineupAlertData = Game["alerts"][number];

/** How a lineup alert reads: the player's plate or a sign, what happened, and the fact under it. */
export function lineupAlertWords(
  alert: Pick<LineupAlertData, "kind" | "personId" | "slot">,
  game: Pick<Game, "people" | "answers" | "team">,
): {
  sign: NeedSign;
  number: string | null;
  title: string;
  note: string | null;
} {
  const person = game.people.find(({ id }) => id === alert.personId);
  const name = person?.name ?? "A player";
  const number = person?.number ?? null;
  if (alert.kind === "late-out")
    return {
      sign: "lineup",
      number,
      title: `${name} dropped out late`,
      note: alert.slot ? slotTitle(alert.slot) : null,
    };
  if (alert.kind === "late-in")
    return {
      sign: "lineup",
      number,
      title: `${name} can make it after all`,
      note: null,
    };
  if (alert.kind === "goalie-out")
    return {
      sign: "lineup",
      number,
      title: person ? `${name} is out` : "Goalie out",
      note: person ? "Goalie" : null,
    };
  if (alert.kind === "below-min") {
    // Saved answers only, as the Discord alert counts.
    const coming = game.answers.filter(({ status }) => status === "in").length;
    return {
      sign: "lineup",
      number: null,
      title: "Lineup needs a look",
      note: `In ${coming} · need ${game.team?.minDressed ?? 0}`,
    };
  }
  return {
    sign: "sheet",
    number: null,
    title: sheetDiffersTitle(person?.name),
    note: null,
  };
}
