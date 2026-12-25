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
import type { TicketState } from "./state";
import { dateClock, dayClock, sameEvening } from "./times";

export type TicketGame = Pick<
  CardGame,
  "id" | "kind" | "opponent" | "starts_at" | "time_zone" | "rink" | "jersey"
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
  full = state === "full",
  was,
  rinkWas,
}: {
  game: TicketGame;
  state: TicketState;
  who: WhosIn;
  /** The lines, once they are out: they stand in place of who is in. */
  lines?: readonly string[];
  face?: PictureSpec;
  /** The first ticket of a club says that reminders come. */
  first?: boolean;
  /** The roles the first message rings; an edit names none. */
  roles?: readonly string[];
  /** Every spot is taken, whatever else the ticket has to say. */
  full?: boolean;
  /** When the game was, if the ticket said so before. */
  was?: number;
  /** Where the game was, if it has just changed rinks. */
  rinkWas?: string;
}): Message {
  const practice = game.kind === "practice";
  const rink = game.rink.trim();
  const to = (action: string) => `tm:game:${game.id}:${action}`;
  // Another date starts the answers again, so the ticket asks for them.
  const dated =
    state === "moved_time" &&
    !!was &&
    !sameEvening(was, game.starts_at, game.time_zone);
  const newTime = state === "moved_time" && !!was && !dated;
  const newRink = state === "moved_rink" && !!rink && !!rinkWas;
  const moved = newTime || newRink;
  const [weekday, ...clockOfDay] = gameDay(game).split(" ");
  const them = game.opponent ? `vs ${name(game.opponent)}` : versus(game);
  const movedSay = newRink
    ? `Moved to ${name(rink)}: ${gameWords(game)}`
    : `Moved to ${clockOfDay.join(" ")}: ${weekday} ${them}`;
  return ticket({
    face,
    say: dated
      ? `New date: ${gameWords(game)}. In or out?`
      : moved
        ? movedSay
        : practice
          ? `Practice ${[gameDay(game), rink && name(rink)].filter(Boolean).join(", ")}. In or out?`
          : `${gameWords(game)}. In or out?`,
    note:
      [
        moved && "Who was in is still in",
        full && "Every spot is taken. In puts you on the waitlist",
      ]
        .filter(Boolean)
        .join(". ") || undefined,
    facts: [
      newRink && [
        "game_moved",
        "Was",
        [was && dayClock(was, game.time_zone), name(rinkWas)]
          .filter(Boolean)
          .join(", "),
      ],
      !newRink && !!was && ["game_moved", "Was", dayClock(was, game.time_zone)],
      [
        "clock",
        practice ? "On the ice" : "Puck drop",
        dateClock(game.starts_at, game.time_zone),
      ],
      kitFact(game, !practice && !moved),
      ...(lines ?? []),
      ...whoFacts(who, !lines),
      first && [
        "reminder",
        "",
        "Reminders come if you have not answered, and on game day",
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
    above: roles.length
      ? [text(roles.map((id) => `<@&${id}>`).join(" "))]
      : undefined,
  });
}
