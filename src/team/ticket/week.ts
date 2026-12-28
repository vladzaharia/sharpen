/** The ticket from the day it is posted until the night begins, and a practice's for good. It only draws what it is given. */
import { placeWords } from "../../core/rink-words";
import {
  answers,
  cut,
  type Fact,
  name,
  text,
  ticket,
} from "../../discord/parts";
import { escapeMarkdown } from "../../discord-layout";
import type { PictureSpec } from "../../pictures/spec";
import type { Message } from "../../protocol";
import { type CardGame, versus } from "../card";
import type { WhosIn } from "../whos-in";
import { whoFacts } from "../whos-in-discord";
import type { TicketState } from "./state";
import { dateClock, dayClock, sameDate } from "./times";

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

/** "Iceplex, Rink 2", without markup; long enough to keep the number of the sheet. */
export const placeSaid = (rink: string) =>
  escapeMarkdown(cut(placeWords(rink), 40));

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

/** An empty net: it keeps a row of its own, whatever the others share. */
const emptyNet = (one: Fact) => typeof one !== "string" && one[0] === "pos_g";

/** At most so many lines: what is over goes into the last of them, so nothing said is lost. */
export function brief(all: readonly Fact[], most = 3): Fact[] {
  const nets = all.filter(emptyNet);
  const facts = all.filter((one) => !emptyNet(one));
  const kept = facts.slice(0, most);
  const last = kept.at(-1);
  if (facts.length <= most || !last) return [...kept, ...nets];
  const rest = facts
    .slice(most)
    .map((one) =>
      typeof one === "string" ? one : one.slice(1).filter(Boolean).join(": "),
    );
  if (typeof last === "string")
    return [...kept.slice(0, -1), [last, ...rest].join("; "), ...nets];
  return [
    ...kept.slice(0, -1),
    [last[0], last[1], [last[2], ...rest].join("; ")],
    ...nets,
  ];
}

export function weekTicket({
  game,
  state,
  who,
  lines,
  face,
  roles = [],
  full = state === "full",
  was,
  rinkWas,
}: {
  game: TicketGame;
  state: TicketState;
  who: WhosIn;
  /** The lines, once they are out: they stand in place of who is in. */
  lines?: readonly Fact[];
  face?: PictureSpec;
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
  const dated = !!was && !sameDate(was, game.starts_at, game.time_zone);
  const newTime = state === "moved_time" && !!was && !dated;
  const newRink = state === "moved_rink" && !!rink && !!rinkWas;
  const moved = newTime || newRink;
  const [weekday, ...clockOfDay] = gameDay(game).split(" ");
  const them = game.opponent ? `vs ${name(game.opponent)}` : versus(game);
  const movedSay = newRink
    ? `Moved to ${placeSaid(rink)}: ${gameWords(game)}`
    : `Moved to ${clockOfDay.join(" ")}: ${weekday} ${them}`;
  return ticket({
    face,
    say: dated
      ? `New date: ${gameWords(game)}. In or out?`
      : moved
        ? movedSay
        : practice
          ? `Practice ${[gameDay(game), rink && placeSaid(rink)].filter(Boolean).join(", ")}. In or out?`
          : `${gameWords(game)}. In or out?`,
    note:
      [
        !!was && !newRink && `Was ${dayClock(was, game.time_zone)}`,
        newRink &&
          `Was ${[was && dayClock(was, game.time_zone), placeSaid(rinkWas)].filter(Boolean).join(", ")}`,
        moved && "Who was in is still in",
        full && "Every spot is taken. In puts you on the waitlist",
      ]
        .filter(Boolean)
        .join(". ") || undefined,
    facts: [
      !face && [
        "clock",
        practice ? "On the ice" : "Puck drop",
        dateClock(game.starts_at, game.time_zone),
      ],
      kitFact(game, !practice && !moved && !face),
      ...(lines ?? []),
      ...(lines
        ? whoFacts(who, false)
        : brief(whoFacts(who, true, 0, true), 2)),
    ],
    buttons: answers(to),
    above: roles.length
      ? [text(roles.map((id) => `<@&${id}>`).join(" "))]
      : undefined,
  });
}
