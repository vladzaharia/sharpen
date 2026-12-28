/** "Which sweater tonight?": the row of a scrimmage ticket, its form and its presses. */

import { dayLabel } from "../core/game-clock";
import { runMutation } from "../core/ledger";
import { F, form, line, type Part, press, row, text } from "../discord/parts";
import { says } from "../discord/refusals";
import { modalValue, privateReply } from "../discord-ui";
import { InputError } from "../errors";
import { paint } from "../pictures/draw";
import type { PictureClub } from "../pictures/spec";
import { answerAndPlace } from "./availability";
import { GAME_SQL } from "./card";
import { shade } from "./coaching/ice-roster";
import { shirtColors } from "./coaching/replay-print";
import { saySweater, sweaterAsk } from "./coaching/sweater-asks";
import type { Sweater, SweaterAsk } from "./coaching/sweater-types";
import type { TeamContext, TeamHandler } from "./discord";
import { dmRows } from "./dm";
import { type DmGame, dmId, dmSubject } from "./dm-messages";
import { playingSeat } from "./game-discord";
import { nightMessage } from "./night-dm";
import { redrawnTicket } from "./nudges";
import { teamRoom } from "./rink/room";

const QUESTION =
  "**Which sweater tonight?**\n-# Teammates see your name on the film.";

/** The question and its answers, under the ticket's own row. */
export function sweaterRow(
  ask: SweaterAsk,
  id: (action: string) => string,
): Part[] {
  const { offer, said } = ask;
  const goal = press("sweatergoal", id("sweater-goal"));
  const last = said
    ? press("keepit", id("sweater-keep"))
    : press("skip", id("sweater-skip"));
  // The id says what the press saves, so an old message saves what it shows.
  const buttons = offer
    ? row([
        press(
          "sweater",
          `${id("sweater")}:${offer.color * 100 + offer.number}`,
          {
            label: `${shirtColors[offer.color]} ${offer.number}`,
          },
        ),
        goal,
        press("sweaterother", id("sweater-other")),
        last,
      ])
    : row([
        goal,
        press("sweaterother", id("sweater-other"), { label: "Choose sweater" }),
        last,
      ]);
  return [line, text(QUESTION), buttons];
}

const LIGHT = new Set([
  "White",
  "Yellow",
  "Gold",
  "Light blue",
  "Lime",
  "Pink",
]);

/** Which of the two sweaters the color he named is. */
export function sweaterKit(
  color: number,
  ask: SweaterAsk,
  jersey: string,
): "light" | "dark" {
  // The game says which of the two is worn tonight, so the team's other color is the other sweater.
  const other = jersey === "light" ? "dark" : "light";
  if (jersey === "light" || jersey === "dark")
    return color === ask.colors[0] ? jersey : other;
  // Without that the color says it, and beside white every other color is the dark one.
  const name = shirtColors[color] ?? "";
  const white = ask.colors.some((one) => shirtColors[one] === "White");
  return (white ? name === "White" : LIGHT.has(name)) ? "light" : "dark";
}

/**
 * Whether the color he named is the club's own, which neither the dark nor the light sweater wears as its body: the
 * shade of its bright field, and not of its dark one. White is the light sweater.
 */
export function inClubColor({ primary, ...club }: PictureClub, color: number) {
  const name = shirtColors[color];
  if (!primary || name === "White") return false;
  const { field, deep } = paint({
    name: club.name,
    short: club.short,
    primary,
    secondary: club.secondary,
  });
  return name === shade(field) && name !== shade(deep);
}

/** What he said, in the words of the ticket's jersey line. */
export function sweaterFact(said: Sweater, ask: SweaterAsk, jersey: string) {
  if (said.answer === "skip") return undefined;
  if (said.answer === "goal") return ["pos_g", "", "In goal tonight"] as const;
  const color = shirtColors[said.color] ?? "";
  return [
    `jersey_${sweaterKit(said.color, ask, jersey)}`,
    "",
    `${color} ${said.number} tonight`,
  ] as const;
}

type Press = {
  context: TeamContext;
  game: DmGame;
  personId: string;
  id: (action: string) => string;
  now: number;
};

const refuse = (words: string) => privateReply(words, dmRows());

/** The game and the player of this press, or why nothing can be done with it. */
function pressed(
  context: TeamContext,
): { press: Press; error?: undefined } | { error: object; press?: undefined } {
  const { sql } = context.core.storage;
  const gameId = dmSubject(context.target.subject).id;
  const game = sql
    .exec<DmGame>(`${GAME_SQL} WHERE games.id = ?`, gameId)
    .toArray()[0];
  if (!game) return { error: refuse(says("game_gone", {})) };
  const playing = playingSeat(context, game.team_id, game.team_name);
  if (playing.error) return { error: playing.error };
  const guildId = context.i.data?.custom_id?.split(":")[2] ?? "";
  return {
    press: {
      context,
      game,
      personId: playing.seat.personId,
      id: (action: string) => dmId(guildId, `gd:${game.id}`, action),
      now: Math.floor(Date.now() / 1000),
    },
  };
}

/**
 * Why the question is not there to be answered any more. Where nothing is wrong with the game or the player, the team has
 * stopped asking: the ticket is drawn without it.
 */
function closed(at: Press) {
  const { context, game, personId, now } = at;
  const { sql } = context.core.storage;
  if (game.status === "cancelled" || game.status === "postponed")
    return refuse(
      says("cancelled", {
        day: dayLabel(game.starts_at, now, game.time_zone),
        postponed: game.status === "postponed",
      }),
    );
  if (now >= game.starts_at) return refuse("The game has started.");
  if (answerAndPlace(sql, game.id, personId)?.status !== "in")
    return refuse("You aren't In for this game.");
  return redraw(at);
}

const asked = ({ context, game, personId, now }: Press) =>
  sweaterAsk(context.core.storage.sql, game.id, personId, now);

/** The ticket again, in the place of the one that was pressed, with the picture it carries. */
function redraw({ context, game, personId, now }: Press, asking = false) {
  const { sql } = context.core.storage;
  const room = teamRoom(sql, game.id, now);
  const message = nightMessage(context.core, game, personId, {
    mine: answerAndPlace(sql, game.id, personId),
    room,
    now,
    asking,
  });
  const data = redrawnTicket(
    sql,
    game.id,
    context.actor.id ?? "",
    message,
    context.i.message,
  );
  return { type: 7, data };
}

/** Saves once, however often Discord delivers the press, and draws what is stored. */
function save(at: Press, said: () => Sweater) {
  const { context, game, personId, now } = at;
  const { core } = context;
  if (!asked(at)) return closed(at);
  const refused = runMutation(
    core.storage,
    "mutations",
    `tm-int:${context.i.id}`,
    () => {
      try {
        saySweater(core.storage.sql, game.id, personId, said(), now);
        return { refused: "" };
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return { refused: error.message };
      }
    },
  ).refused;
  return refused ? refuse(refused) : redraw(at);
}

const on =
  (act: (at: Press) => object): TeamHandler =>
  (context) => {
    const found = pressed(context);
    return found.press ? act(found.press) : found.error;
  };

export const SWEATER_HANDLERS: Partial<Record<string, TeamHandler>> = {
  sweater: on((at) => {
    const coded = Number(at.context.target.arg);
    return save(at, () => ({
      answer: "worn",
      color: Math.floor(coded / 100),
      number: coded % 100,
    }));
  }),
  "sweater-goal": on((at) => save(at, () => ({ answer: "goal" }))),
  "sweater-skip": on((at) => save(at, () => ({ answer: "skip" }))),
  "sweater-change": on((at) => (asked(at) ? redraw(at, true) : closed(at))),
  "sweater-keep": on((at) => (asked(at) ? redraw(at) : closed(at))),
  "sweater-other": on((at) => {
    const { game } = at;
    const ask = asked(at);
    if (!ask) return closed(at);
    const tonight = game.jersey === "dark" || game.jersey === "light";
    return form(at.id("sweater-submit"), "Sweater tonight", [
      F.select(
        "color",
        "Color",
        ask.colors.map((color, place) => ({
          label: shirtColors[color] ?? "",
          value: String(color),
          on: tonight && !place,
        })),
      ),
      F.write("number", "Number", { must: true, max: 2 }),
    ]);
  }),
  "sweater-submit": on((at) => {
    const { i } = at.context;
    const typed = modalValue(i, "number")?.value?.trim() ?? "";
    return save(at, () => ({
      answer: "worn",
      color: Number(modalValue(i, "color")?.values?.[0]),
      number: /^\d{1,2}$/.test(typed) ? Number(typed) : Number.NaN,
    }));
  }),
};
