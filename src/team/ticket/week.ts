/** The ticket from the day it is posted until the night begins, and a practice's for good. It only draws what it is given. */
import {
  answers,
  type Fact,
  name,
  press,
  text,
  ticket,
} from "../../discord/parts";
import type { PictureSpec } from "../../pictures/spec";
import type { Message } from "../../protocol";
import { type CardGame, versus } from "../card";
import type { WhosIn } from "../whos-in";
import { whoFacts } from "../whos-in-discord";
import { type TicketState, ticketMoved } from "./state";
import { dateClock, dayClock } from "./times";

export type TicketGame = Pick<
  CardGame,
  | "id"
  | "kind"
  | "opponent"
  | "starts_at"
  | "time_zone"
  | "rink"
  | "jersey"
  | "previous_starts_at"
>;

/** "Thu 9:30 PM" */
export const gameDay = (game: Pick<CardGame, "starts_at" | "time_zone">) =>
  dayClock(game.starts_at, game.time_zone);
/** "Thu 9:30 PM vs Northshore" */
export const gameWords = (
  game: Pick<CardGame, "starts_at" | "time_zone" | "opponent" | "kind">,
) =>
  `${gameDay(game)} ${game.opponent ? `vs ${name(game.opponent)}` : versus(game)}`;

/** The jersey and the rink, as far as they are known. */
export const kitFact = (
  game: Pick<CardGame, "jersey" | "rink">,
  rink = true,
): Fact | false => {
  const where = rink && game.rink.trim() ? name(game.rink.trim()) : "";
  if (game.jersey !== "dark" && game.jersey !== "light")
    return where && ["rink", "", where];
  const jersey = game.jersey === "dark" ? "Dark jersey" : "Light jersey";
  return [
    `jersey_${game.jersey}`,
    "",
    [jersey, where].filter(Boolean).join(", "),
  ];
};

export function weekTicket({
  game,
  state,
  who,
  lines,
  face,
  first,
  roles = [],
}: {
  game: TicketGame;
  state: TicketState;
  who: WhosIn;
  /** The lines, once they are out: they stand in place of who is in. */
  lines?: readonly string[];
  face?: PictureSpec;
  /** The first ticket of a club says that reminders come. */
  first?: boolean;
  /** The roles the first message rings; an edit never does. */
  roles?: readonly string[];
}): Message {
  const practice = game.kind === "practice";
  const rink = game.rink.trim();
  const to = (action: string) => `tm:game:${game.id}:${action}`;
  return ticket({
    face,
    say: practice
      ? `Practice ${[gameDay(game), rink && name(rink)].filter(Boolean).join(", ")}. In or out?`
      : `${gameWords(game)}. In or out?`,
    note:
      state === "full"
        ? "Every spot is taken. In puts you on the waitlist"
        : undefined,
    facts: [
      [
        "clock",
        practice ? "On the ice" : "Puck drop",
        dateClock(game.starts_at, game.time_zone),
      ],
      ticketMoved(state) &&
        !!game.previous_starts_at && [
          "game_moved",
          "Was",
          dayClock(game.previous_starts_at, game.time_zone),
        ],
      kitFact(game, !practice),
      ...(lines ?? []),
      ...whoFacts(who, !lines),
      first && [
        "reminder",
        "",
        "You get a reminder if you have not answered, and your night",
      ],
    ],
    buttons: first
      ? [
          answers(to),
          [
            press("reminders", "tm:me:-:reminders", {
              label: "Change reminders",
            }),
          ],
        ]
      : answers(to),
    more: roles.length
      ? [text(roles.map((id) => `<@&${id}>`).join(" "))]
      : undefined,
  });
}
