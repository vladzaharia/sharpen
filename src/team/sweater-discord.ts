/** "Which sweater tonight?": the row of a scrimmage ticket, its form and its presses. */

import { runMutation } from "../core/ledger";
import { F, form, line, type Part, press, row, text } from "../discord/parts";
import { says } from "../discord/refusals";
import { modalValue, privateReply } from "../discord-ui";
import { InputError } from "../errors";
import { answerAndPlace } from "./availability";
import { GAME_SQL } from "./card";
import { shirtColors } from "./coaching/replay-print";
import { saySweater, sweaterAsk } from "./coaching/sweater-asks";
import type { Sweater, SweaterAsk } from "./coaching/sweater-types";
import type { TeamContext, TeamHandler } from "./discord";
import { dmRows } from "./dm";
import { type DmGame, dmId, dmSubject } from "./dm-messages";
import { playingSeat } from "./game-discord";
import { nightMessage } from "./night-dm";
import { teamRoom } from "./rink/room";
import { redrawn } from "./ticket/answers";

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

/** What he said, in the words of the ticket's jersey line. */
export function sweaterFact(said: Sweater, ask: SweaterAsk, jersey: string) {
  if (said.answer === "skip") return undefined;
  if (said.answer === "goal") return ["pos_g", "", "In goal tonight"] as const;
  const color = shirtColors[said.color] ?? "";
  // The game says which of the two is worn tonight; without that the color says it.
  const light =
    (jersey === "light" || jersey === "dark") && said.color === ask.colors[0]
      ? jersey === "light"
      : LIGHT.has(color);
  return [
    light ? "jersey_light" : "jersey_dark",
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

/** Why the question is not there to be answered any more. */
const closed = ({ game, now }: Press) =>
  refuse(
    now >= game.starts_at
      ? "The game has started."
      : "You aren't In for this game.",
  );

const asked = ({ context, game, personId, now }: Press) =>
  sweaterAsk(context.core.storage.sql, game.id, personId, now);

/** The ticket again, in the place of the one that was pressed, with the picture it carries. */
function redraw({ context, game, personId, now }: Press, asking = false) {
  const { sql } = context.core.storage;
  const room = teamRoom(sql, game.id, now);
  return {
    type: 7,
    data: redrawn(
      nightMessage(context.core, game, personId, {
        mine: answerAndPlace(sql, game.id, personId),
        room,
        now,
        asking,
      }),
      context.i.message,
    ),
  };
}

/** Saves once, however often Discord delivers the press, and draws what is stored. */
function save(at: Press, said: () => Sweater) {
  const { context, game, personId, now } = at;
  const { core } = context;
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
