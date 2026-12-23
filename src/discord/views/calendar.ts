/** Calendar: the nights ahead on every club, one night of them, and time away. */

import {
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import { Temporal } from "@js-temporal/polyfill";
import { modalValue } from "../../discord-ui";
import { InputError } from "../../errors";
import type { Settings } from "../../settings";
import { type Answer, answer } from "../../team/availability";
import { type CardGame, versus } from "../../team/card";
import type { TeamContext, TeamHandler } from "../../team/discord-controls";
import { SKIP_GAMES } from "../../team/my-games";
import { DEFAULT_TIMEZONE } from "../../zones";
import { fact, pick, press, row, text, view } from "../parts";
import { says } from "../refusals";
import {
  answerTo,
  clock,
  day,
  four,
  idOf,
  jersey,
  local,
  type Seat,
  seat,
  under,
  weekday,
  what,
} from "./private";

const MARK = {
  in: ["answer_in", "In"],
  maybe: ["answer_maybe", "Maybe"],
  out: ["answer_out", "Out"],
} as const;
const statusOf = (mine: Seat, game: CardGame) =>
  mine.answers.get(game.id)?.status;
const stateWord = (mine: Seat, game: CardGame) => {
  const row = mine.answers.get(game.id);
  if (!row) return "Not answered";
  return row.status === "out" && row.source === "away"
    ? "Out, away"
    : MARK[row.status][1];
};

const nights = (context: TeamContext, mine: Seat, shown?: string) =>
  pick(
    idOf(context, "night"),
    shown ? "Another game" : "Open a game",
    mine.games.map((game) => ({
      label: `${day(game)}, ${clock(game)} ${versus(game)}`,
      value: game.id,
      note: stateWord(mine, game),
      emoji: MARK[statusOf(mine, game) as Answer]?.[0] ?? "answer_none",
    })),
    shown,
  );

export function calendarView(context: TeamContext, done?: string) {
  const mine = seat(context);
  const ways = four(context, "calendar");
  if (!mine?.games.length)
    return view({
      done,
      body: [
        text(
          mine ? "### No games yet" : "### No team here yet, so no next game",
        ),
      ],
      ways,
    });
  const today = local(mine.now).toPlainDate();
  // Weeks run Monday to Sunday.
  const sunday = today.add({ days: 7 - today.dayOfWeek });
  const groups: [string, CardGame[]][] = [
    ["This week", []],
    ["Next week", []],
    ["Later", []],
  ];
  for (const game of mine.games.slice(0, 12)) {
    const date = local(game.starts_at, game.time_zone).toPlainDate();
    const at =
      Temporal.PlainDate.compare(date, sunday) <= 0
        ? 0
        : Temporal.PlainDate.compare(date, sunday.add({ days: 7 })) <= 0
          ? 1
          : 2;
    groups[at]?.[1].push(game);
  }
  const open = mine.games.filter((game) => !mine.answers.has(game.id)).length;
  const count = `${mine.games.length} ${mine.games.length === 1 ? "night" : "nights"}`;
  // A list holds no more than this, so a longer season is not counted.
  const total = mine.games.length === SKIP_GAMES ? `Next ${count}` : count;
  return view({
    done,
    body: [
      text(`### ${total}${open ? `, ${open} to answer` : ""}`),
      ...groups
        .filter(([, games]) => games.length)
        .map(([title, games]) =>
          text(
            [
              `**${title}**`,
              ...games.map((game) =>
                fact(
                  MARK[statusOf(mine, game) as Answer]?.[0] ?? "answer_none",
                  day(game),
                  `${what(game)}. ${stateWord(mine, game)}`,
                ),
              ),
            ].join("\n"),
          ),
        ),
      nights(context, mine),
      row([
        press("open", idOf(context, "several"), { label: "Pick the games" }),
        press("open", idOf(context, "away"), { label: "Time away" }),
      ]),
    ],
    ways,
  });
}

function nightView(
  context: TeamContext,
  mine: Seat,
  game: CardGame,
  done?: string,
) {
  const status = statusOf(mine, game);
  const facts = [
    game.rink && fact("venue", "Rink", game.rink),
    jersey(game),
  ].filter(Boolean);
  const answers = (["in", "maybe", "out"] as const)
    .filter((other) => other !== status)
    .map((other) => press(other, idOf(context, `night-${other}`, game.id)));
  return view({
    done,
    body: [
      text(
        `### ${weekday(game)} ${what(game)}. ${status ? `You are ${status === "maybe" ? "a maybe" : status}` : "In or out?"}`,
      ),
      ...(facts.length ? [text(facts.join("\n"))] : []),
      nights(context, mine, game.id),
      row(answers as unknown as Parameters<typeof row>[0]),
    ],
    ways: under(context, "calendar"),
  });
}

function show(context: TeamContext, id: string, done?: string) {
  const mine = seat(context);
  const game = mine?.games.find((one) => one.id === id);
  return answerTo(
    context,
    mine && game
      ? nightView(context, mine, game, done)
      : calendarView(context, done),
  );
}

const answerNight =
  (status: Answer): TeamHandler =>
  (context) => {
    const mine = seat(context);
    const id = context.target.subject.replace(/^mg:/, "");
    let done: string | undefined;
    if (mine) {
      try {
        answer(context.core.storage.sql, mine.who, mine.now, {
          gameId: id,
          status,
          ...(context.dm ? { source: "dm" as const } : {}),
        });
        done = `${MARK[status][1]} saved`;
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        done = error.message;
      }
    }
    return show(context, id, done);
  };

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
/** "Dec 27", "December 27" or "2027-01-03". A day without a year is the next one to come. */
export function readDay(
  typed: string,
  today: Temporal.PlainDate,
): Temporal.PlainDate | undefined {
  const words = typed.trim().toLowerCase();
  try {
    if (/^\d{4}-\d{2}-\d{2}$/.test(words))
      return Temporal.PlainDate.from(words);
    const found = /^([a-z]{3,9})\.? +(\d{1,2})$/.exec(words);
    const month = found && MONTHS.indexOf(found[1]?.slice(0, 3) ?? "") + 1;
    if (!found || !month) return undefined;
    const date = Temporal.PlainDate.from(
      { year: today.year, month, day: Number(found[2]) },
      { overflow: "reject" },
    );
    return Temporal.PlainDate.compare(date, today) < 0
      ? date.add({ years: 1 })
      : date;
  } catch {
    return undefined;
  }
}

const openAway: TeamHandler = (context) => {
  const field = (id: string, label: string, hint: string) =>
    new LabelBuilder()
      .setLabel(label)
      .setTextInputComponent(
        new TextInputBuilder()
          .setCustomId(id)
          .setStyle(1)
          .setRequired(true)
          .setMaxLength(20)
          .setPlaceholder(hint),
      );
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(idOf(context, "away-days"))
      .setTitle("Time away")
      .addLabelComponents(
        field("from", "First day away", "Dec 27"),
        field("to", "Last day away", "Jan 3").setDescription(
          "Out for every night in these days. Your team sees Out, not why",
        ),
      )
      .toJSON(),
  };
};

const saveAway: TeamHandler = (context) => {
  const now = Math.floor(Date.now() / 1000);
  // Typed days are the club's days, wherever a game is played.
  const zone =
    context.core.storage.kv.get<Partial<Settings>>("settings")?.timeZone ??
    DEFAULT_TIMEZONE;
  const today = local(now, zone).toPlainDate();
  const day = (id: string, like: string, after = today) => {
    const typed = String(modalValue(context.i, id)?.value ?? "");
    const read = readDay(typed, after);
    if (read) return read;
    const facts = { typed, kind: "day" as const, like };
    throw new InputError(
      `"${typed.slice(0, 24)}" is not a day. Nothing was saved`,
      id,
      says("unread", facts),
    );
  };
  const from = day("from", "Dec 27");
  // The last day follows the first, also over the new year.
  const to = day("to", "Jan 3", from);
  // Every night in the days, past what one list holds.
  const mine = seat(context, 500);
  let out = 0;
  let done: string | undefined;
  for (const game of mine?.games ?? []) {
    const date = local(game.starts_at, zone).toPlainDate();
    if (
      Temporal.PlainDate.compare(date, from) < 0 ||
      Temporal.PlainDate.compare(date, to) > 0
    )
      continue;
    try {
      answer(context.core.storage.sql, mine?.who as Seat["who"], now, {
        gameId: game.id,
        status: "out",
        source: "away",
      });
      out++;
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      done = error.message;
    }
  }
  const short = (date: Temporal.PlainDate) =>
    date.toLocaleString("en-US", { month: "short", day: "numeric" });
  return answerTo(
    context,
    calendarView(
      context,
      done ??
        `Away ${short(from)} to ${short(to)}. Out for ${out} ${out === 1 ? "night" : "nights"}`,
    ),
  );
};

export const CALENDAR_HANDLERS: Partial<Record<string, TeamHandler>> = {
  calendar: (context) => answerTo(context, calendarView(context)),
  night: (context) => show(context, context.i.data?.values?.[0] ?? ""),
  "night-in": answerNight("in"),
  "night-maybe": answerNight("maybe"),
  "night-out": answerNight("out"),
  away: openAway,
  "away-days": saveAway,
};
