// The pictures of a team's evening beside the game itself: whose turn it is, what was voted, the lines, one player's night.
import { DUTY_NAMES } from "../copy";
import type { Core } from "../core/module";
import { numberOf } from "../people/facts";
import type { CardGame } from "../team/card";
import type { Duty } from "../team/duties";
import { slotKind, slotLine, slotOrder } from "../team/lineup-slots";
import { people } from "../team/whos-in";
import { teamClub } from "./club";
import { gamePicture, yoursPicture } from "./game";
import type { PictureSpec } from "./spec";

const worn = (core: Core, teamId: string, personId: string) => {
  const sql = core.storage.sql;
  const who = people(sql).get(personId)?.name ?? "";
  const number = numberOf(sql, personId, teamId) || undefined;
  return { who, ...(number && { number }) };
};
const kitOf = (game: CardGame) =>
  game.jersey === "light" ? ("light" as const) : ("dark" as const);

/** Whose turn a duty is on a game, or that nobody has it. */
export function dutyPicture(
  core: Core,
  game: CardGame,
  duty: Duty,
  personId?: string | null,
): PictureSpec | undefined {
  const spec = gamePicture(core, game);
  if (!spec) return;
  const { us, day, date, rink, arena } = spec.data;
  const his = personId ? worn(core, game.team_id, personId) : undefined;
  return {
    face: "duty",
    alt: `${DUTY_NAMES[duty]}: ${his?.who || "nobody yet"}, ${spec.alt}`,
    data: {
      us,
      duty: DUTY_NAMES[duty],
      ...his,
      kit: kitOf(game),
      day,
      date,
      rink,
      ...(arena && { arena }),
    },
  };
}

/** How a team voted, the winner first; nothing before there is a vote. */
export function votesPicture(
  core: Core,
  teamId: string,
  answers: { word: string; votes: number }[],
): PictureSpec | undefined {
  const us = teamClub(core, teamId);
  const total = answers.reduce((sum, one) => sum + one.votes, 0);
  if (!us || !total) return;
  return {
    face: "votes",
    alt: answers.map((one) => `${one.word}: ${one.votes}`).join(", "),
    data: { us, answers, total },
  };
}

/** The lines on a board; nothing while no place on the ice is given. */
export function linesPicture(
  core: Core,
  game: CardGame,
  slots: readonly { slot: string; personId: string | null }[],
): PictureSpec | undefined {
  const spec = gamePicture(core, game);
  if (!spec) return;
  const rows = (kind: "line" | "pair") => {
    const found = new Map<
      number,
      { slot: string; personId: string | null }[]
    >();
    for (const one of [...slots].sort((a, b) => slotOrder(a.slot, b.slot)))
      if (slotKind(one.slot) === kind)
        found.set(slotLine(one.slot), [
          ...(found.get(slotLine(one.slot)) ?? []),
          one,
        ]);
    return [...found.values()].slice(0, 4).map((row) => {
      const three = row.slice(0, 3);
      // The center stands between the wings.
      if (three.length === 3 && /^L\d+C$/.test(three[0]?.slot ?? ""))
        three.splice(1, 0, ...three.splice(0, 1));
      return three.map((one) => spot(one.personId));
    });
  };
  // Everybody's names once, not again for each of up to 21 places.
  const team = people(core.storage.sql, game.team_id);
  const spot = (personId: string | null) => {
    if (!personId) return null;
    const { name: who = "", number } = team.get(personId) ?? {};
    return { who, ...(number && { number }) };
  };
  const lines = rows("line");
  const pairs = rows("pair");
  if (![...lines, ...pairs].flat().some(Boolean)) return;
  const goal = slots.find(
    (one) => slotKind(one.slot) === "goal" && slotLine(one.slot) === 1,
  );
  const said = (row: { who: string }[] | ReturnType<typeof spot>[]) =>
    row.map((one) => one?.who || "open").join(", ");
  const goalie = spot(goal?.personId ?? null);
  return {
    face: "board",
    alt: [
      ...lines.map((row, n) => `Line ${n + 1}: ${said(row)}`),
      ...pairs.map((row, n) => `D pair ${n + 1}: ${said(row)}`),
      `Goalie: ${goalie?.who || "open"}`,
    ].join(". "),
    data: {
      us: spec.data.us,
      kit: kitOf(game),
      day: spec.data.day,
      date: spec.data.date,
      lines,
      pairs,
      goalie,
    },
  };
}

/** One player's night: the figure large beside their sweater, and how the game ended. */
export function nightPicture(
  core: Core,
  game: CardGame,
  personId: string,
  figure: { big: string; word: string; ended?: string },
): PictureSpec | undefined {
  const spec = yoursPicture(core, game, {
    ...worn(core, game.team_id, personId),
    word: figure.word,
  });
  return (
    spec && {
      ...spec,
      alt: `${spec.data.who}: ${figure.big} ${figure.word}, ${spec.alt.slice(figure.word.length + 2)}`,
      data: {
        ...spec.data,
        big: figure.big,
        ...(figure.ended && { place: figure.ended }),
      },
    }
  );
}

/** The sweater of the MVP, or the one nobody wears before there is one. */
export function mvpPicture(
  core: Core,
  teamId: string,
  personId?: string | null,
): PictureSpec | undefined {
  const us = teamClub(core, teamId);
  if (!us) return;
  if (!personId)
    return {
      face: "sweater",
      alt: "No MVP yet",
      data: { us, open: "MVP" },
    };
  const his = worn(core, teamId, personId);
  return {
    face: "sweater",
    alt: `${his.who}'s sweater`,
    data: { us, ...his },
  };
}

/** The front of a sweater with the letter just sewn on. */
export function letterPicture(
  core: Core,
  teamId: string,
  personId: string,
  letter: "A" | "C",
): PictureSpec | undefined {
  const us = teamClub(core, teamId);
  if (!us) return;
  const who = people(core.storage.sql).get(personId)?.name ?? "";
  return {
    face: "sweater",
    alt: `${who}'s sweater with ${letter === "A" ? "an A" : "a C"}`,
    data: { us, letter },
  };
}
