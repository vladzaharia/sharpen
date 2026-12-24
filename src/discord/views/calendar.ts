/** Calendar: the nights ahead on every club, one night of them, and time away. */

import {
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import { Temporal } from "@js-temporal/polyfill";
import { inWord, yesWords } from "../../copy";
import { escapeMarkdown, escapeText } from "../../discord-layout";
import { modalValue } from "../../discord-ui";
import { InputError, UnreadDay } from "../../errors";
import { teamClub } from "../../pictures/club";
import type { Settings } from "../../settings";
import type { Answer } from "../../team/availability";
import { type CardGame, GAME_SQL, versus } from "../../team/card";
import type { TeamContext, TeamHandler } from "../../team/discord-controls";
import { askSpots, atStake } from "../../team/game-discord";
import { SKIP_GAMES } from "../../team/my-games";
import { withOffer } from "../../team/offer-discord";
import { answerWithOffer, type ShownOffer } from "../../team/offer-store";
import { publishedSpot } from "../../team/roster";
import { acceptedSpot } from "../../team/sub-seat";
import { saveTimeAway, takeTimeAwayBack, tripsOf } from "../../team/time-away";
import { waitlistPlace } from "../../team/waitlist";
import { DEFAULT_TIMEZONE } from "../../zones";
import { cut, fact, pick, press, row, text, view } from "../parts";
import { askFirst, nextView, whenAndWear, whoLines } from "./next";
import {
  answerTo,
  clock,
  day,
  four,
  idOf,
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
const placeOf = (context: TeamContext, mine: Seat, game: CardGame) =>
  waitlistPlace(context.core.storage.sql, game.id, mine.personId);
const stateWord = (context: TeamContext, mine: Seat, game: CardGame) => {
  const row = mine.answers.get(game.id);
  if (!row) return "Not answered";
  if (row.status === "in") return inWord(placeOf(context, mine, game));
  return row.status === "out" && row.source === "away"
    ? "Out, away"
    : MARK[row.status][1];
};

/** Nights he said yes to for a club that is not his. */
function subbing(context: TeamContext, mine: Seat) {
  return context.core.storage.sql
    .exec<CardGame>(
      `${GAME_SQL} WHERE games.status = 'scheduled' AND games.archived_at IS NULL AND teams.archived_at IS NULL AND games.starts_at > ? AND games.id IN (SELECT sub_asks.game_id FROM sub_ask_people JOIN sub_asks ON sub_asks.id = sub_ask_people.ask_id WHERE sub_ask_people.person_id = ? AND sub_ask_people.state = 'accepted')`,
      mine.now,
      mine.personId,
    )
    .toArray()
    .filter((game) => !mine.games.some((own) => own.id === game.id));
}
const subSpot = (context: TeamContext, mine: Seat, game: CardGame) =>
  mine.games.some((own) => own.id === game.id)
    ? null
    : acceptedSpot(context.core.storage.sql, game.id, mine.personId);
const clubOf = (context: TeamContext, game: CardGame) =>
  escapeMarkdown(teamClub(context.core, game.team_id)?.name ?? "another club");

/** The nights listed: a game under way first, then what is ahead. */
const listed = (context: TeamContext, mine: Seat) => [
  ...(mine.live ? [mine.live] : []),
  ...[...mine.games, ...subbing(context, mine)].sort(
    (a, b) => a.starts_at - b.starts_at,
  ),
];
/** "Thu, Dec 17" */
const date = (game: CardGame) =>
  local(game.starts_at, game.time_zone).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
const mark = (mine: Seat, game: CardGame) =>
  MARK[statusOf(mine, game) as Answer]?.[0] ?? "answer_none";

/** "Started", "In, Line 2", "Not answered". */
function standing(context: TeamContext, mine: Seat, game: CardGame) {
  if (game.id === mine.live?.id) return "Started";
  const seated = subSpot(context, mine, game);
  if (seated) return seated.kind === "goalie" ? "In, in goal" : "In, as a sub";
  const word = stateWord(context, mine, game);
  if (statusOf(mine, game) !== "in") return word;
  const line = /^L(\d+)/.exec(
    publishedSpot(context.core.storage.sql, game.id, mine.personId)?.slot ?? "",
  );
  return line ? `${word}, Line ${line[1]}` : word;
}

/** The other unanswered night of the same day, if this one is unanswered too. */
function against(mine: Seat, game: CardGame) {
  if (statusOf(mine, game)) return undefined;
  return mine.games.find(
    (other) =>
      other.id !== game.id &&
      date(other) === date(game) &&
      !statusOf(mine, other),
  );
}

const nights = (context: TeamContext, mine: Seat, another = false) =>
  pick(
    idOf(context, "night"),
    another ? "Another game" : "Open a game",
    listed(context, mine)
      .slice(0, SKIP_GAMES)
      .map((game) => {
        const seated = !!subSpot(context, mine, game);
        const other = against(mine, game);
        const clash =
          other &&
          (other.team_id === game.team_id
            ? "another game"
            : `the ${clubOf(context, other)}`);
        return {
          label: seated
            ? `${date(game)} with the ${clubOf(context, game)}`
            : `${date(game)}${game.opponent ? " " : ", "}${versus(game)}`,
          value: game.id,
          note: `${standing(context, mine, game)}${clash ? `, same night as ${clash}` : ""}`,
          emoji: seated
            ? ("answer_in" as const)
            : clash
              ? ("warning" as const)
              : mark(mine, game),
        };
      }),
  );

/** One line a day; two games on one day share it. */
function dayLines(context: TeamContext, mine: Seat, games: CardGame[]) {
  const days = new Map<string, CardGame[]>();
  for (const game of games) {
    const key = date(game);
    days.set(key, [...(days.get(key) ?? []), game]);
  }
  return [...days.values()].map((same) => {
    const [first] = same as [CardGame];
    if (same.length === 1 && subSpot(context, mine, first))
      return fact(
        "answer_in",
        day(first),
        `${clock(first)}, sub for the ${clubOf(context, first)}`,
      );
    if (same.length === 1)
      return fact(
        mark(mine, first),
        day(first),
        `${what(first)}. ${standing(context, mine, first)}`,
      );
    const each = same.map((game) => {
      const club =
        game.team_id === first.team_id
          ? undefined
          : teamClub(context.core, game.team_id)?.name;
      return club
        ? `${clock(game)} with the ${escapeMarkdown(club)}`
        : what(game);
    });
    return fact(
      "warning",
      day(first),
      `${same.length} games: ${each.join(", ")}`,
    );
  });
}

/** "6 nights before Jan 3, 3 to answer", or what is left before time away. */
function head(mine: Seat, games: CardGame[]) {
  const nightsOf = (count: number) =>
    `${count} ${count === 1 ? "night" : "nights"}`;
  const away = (game: CardGame) => {
    const own = mine.answers.get(game.id);
    return own?.status === "out" && own.source === "away";
  };
  const open = mine.games.filter((game) => !mine.answers.has(game.id)).length;
  const left = games.findLastIndex((game) => !away(game)) + 1;
  if (left && left < games.length)
    return `${nightsOf(left)} on the ice, then you are away`;
  // A list holds no more than this, so a longer season has no end date to give.
  if (mine.games.length === SKIP_GAMES)
    return `Next ${nightsOf(SKIP_GAMES)}${open ? `, ${open} to answer` : ""}`;
  const last = games.at(-1) as CardGame;
  const after = local(last.starts_at, last.time_zone)
    .add({ days: 1 })
    .toLocaleString("en-US", { month: "short", day: "numeric" });
  return `${nightsOf(games.length)} before ${after}${open ? `, ${open} to answer` : ""}`;
}

/** Typed days are the club's days, wherever a game is played. */
const clubZone = (context: TeamContext) =>
  context.core.storage.kv.get<Partial<Settings>>("settings")?.timeZone ??
  DEFAULT_TIMEZONE;
/** "Dec 27 to Jan 3, 2027": a year is named when it is not this one. */
function span(
  first: Temporal.PlainDate,
  last: Temporal.PlainDate,
  today: Temporal.PlainDate,
) {
  const words = (date: Temporal.PlainDate) =>
    date.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      // Within a year of today the date names itself.
      ...(date.year === today.year || Math.abs(today.until(date).days) < 300
        ? {}
        : { year: "numeric" }),
    });
  return first.equals(last)
    ? words(first)
    : `${words(first)} to ${words(last)}`;
}

/** Trips on one page of Calendar. */
const TRIPS = 3;

/** The reader's trips, each to be taken back, and the presses that turn the page. */
function tripList(context: TeamContext, mine: Seat, page: number) {
  const all = tripsOf(context.core.storage.sql, mine.personId, mine.now);
  const pages = Math.max(1, Math.ceil(all.length / TRIPS));
  const at = Math.max(0, Math.min(page || 0, pages - 1));
  const today = local(mine.now, clubZone(context)).toPlainDate();
  const turn = (to: number) => idOf(context, "trips", String(to));
  return {
    list: all.slice(at * TRIPS, (at + 1) * TRIPS).map((trip) => ({
      type: 9 as const,
      components: [
        {
          type: 10 as const,
          content: `**Away** ${span(Temporal.PlainDate.from(trip.first_day), Temporal.PlainDate.from(trip.last_day), today)}`,
        },
      ],
      accessory: press("undo", idOf(context, "away-undo", trip.id), {
        label: "Not away",
      }),
    })),
    turns: [
      ...(at > 0 ? [press("newer", turn(at - 1))] : []),
      ...(at < pages - 1 ? [press("older", turn(at + 1))] : []),
    ],
  };
}

export function calendarView(context: TeamContext, done?: string, page = 0) {
  const mine = seat(context);
  const ways = four(context, "calendar");
  const ahead = mine ? listed(context, mine) : [];
  if (!mine)
    return view({
      done,
      body: [text("### No team here yet, so no next game")],
      ways,
    });
  const trips = tripList(context, mine, page);
  const timeAway = press("open", idOf(context, "away"), { label: "Time away" });
  if (!ahead.length)
    return view({
      done,
      body: [
        text("### No games yet"),
        ...trips.list,
        row([timeAway, ...trips.turns] as unknown as Parameters<typeof row>[0]),
      ],
      ways,
    });
  const today = local(mine.now, clubZone(context)).toPlainDate();
  // Weeks run Monday to Sunday.
  const sunday = today.add({ days: 7 - today.dayOfWeek });
  const groups: [string, CardGame[]][] = [
    ["This week", []],
    ["Next week", []],
    ["Later", []],
  ];
  const games = ahead.slice(0, 12);
  for (const game of games) {
    const date = local(game.starts_at, game.time_zone).toPlainDate();
    const at =
      Temporal.PlainDate.compare(date, sunday) <= 0
        ? 0
        : Temporal.PlainDate.compare(date, sunday.add({ days: 7 })) <= 0
          ? 1
          : 2;
    groups[at]?.[1].push(game);
  }
  const ranging = [
    press("open", idOf(context, "several"), {
      label: "Pick the games",
      look: mine.games.some((game) => !mine.answers.has(game.id))
        ? "main"
        : "plain",
    }),
    timeAway,
  ] as const;
  return view({
    done,
    body: [
      text(`### ${head(mine, games)}`),
      ...groups
        .filter(([, inside]) => inside.length)
        .map(([title, inside]) =>
          text([`**${title}**`, ...dayLines(context, mine, inside)].join("\n")),
        ),
      nights(context, mine),
      ...trips.list,
      row([...ranging, ...trips.turns] as unknown as Parameters<typeof row>[0]),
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
  const practice = game.kind === "practice";
  const own = mine.answers.get(game.id)?.note;
  const said = !status
    ? "In or out?"
    : status === "in"
      ? yesWords(placeOf(context, mine, game), "You are in")
      : `You are ${status === "maybe" ? "a maybe" : status}`;
  const whom = practice ? "" : `${game.opponent ? " " : ", "}${versus(game)}`;
  // Cut before escaping, so that the heading fits and no escape is halved.
  const name = escapeMarkdown(
    cut(
      `${practice ? "Practice " : ""}${weekday(game)} ${clock(game)}${whom}${game.rink ? `, ${game.rink}` : ""}`,
      60 - said.length - ". ".length,
    ),
  );
  const answers = (["in", "maybe", "out"] as const)
    .filter((other) => other !== status)
    .map((other) => press(other, idOf(context, `night-${other}`, game.id)));
  return view({
    done,
    body: [
      text(`### ${name}. ${said}`),
      text(
        [
          ...whenAndWear(game),
          ...whoLines(context, game, mine),
          own && fact("note", "Your note", escapeText(own)),
        ]
          .filter(Boolean)
          .join("\n"),
      ),
      nights(context, mine, true),
      row([
        ...answers,
        press("note", idOf(context, "note", game.id)),
      ] as unknown as Parameters<typeof row>[0]),
    ],
    ways: under(context, "calendar"),
  });
}

function show(
  context: TeamContext,
  id: string,
  done?: string,
  offer: ShownOffer | null = null,
) {
  const mine = seat(context);
  // A game under way has nothing to answer: it is shown as Next shows it.
  if (id && mine?.live?.id === id) return answerTo(context, nextView(context));
  const game = mine?.games.find((one) => one.id === id);
  const other =
    mine && !game && subbing(context, mine).find((one) => one.id === id);
  if (other)
    return answerTo(
      context,
      view({
        body: [
          text(
            `### You sub for the ${clubOf(context, other)}: ${weekday(other)} ${what(other)}`,
          ),
          text(whenAndWear(other).filter(Boolean).join("\n")),
          nights(context, mine as Seat, true),
        ],
        ways: under(context, "calendar"),
      }),
    );
  const message =
    mine && game
      ? nightView(context, mine, game, done)
      : calendarView(context, done);
  return answerTo(
    context,
    offer
      ? withOffer(message, context, offer, Math.floor(Date.now() / 1000))
      : message,
  );
}

const answerNight =
  (status: Answer): TeamHandler =>
  (context) => {
    const mine = seat(context);
    const id = context.target.subject.replace(/^mg:/, "");
    let done: string | undefined;
    let offer: ShownOffer | null = null;
    if (mine) {
      const asked = askFirst(context, mine, id, status);
      if (asked) return asked;
      try {
        offer = answerWithOffer(context.core.storage, mine.who, mine.now, {
          gameId: id,
          status,
          ...(context.dm ? { source: "dm" as const } : {}),
        }).offer;
        done =
          status === "in"
            ? yesWords(placeOf(context, mine, { id } as CardGame), "In saved")
            : `${MARK[status][1]} saved`;
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        done = error.message;
      }
    }
    return show(context, id, done, offer);
  };

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
/** The longest one trip can be. */
const MOST_DAYS = 60;

/** "Dec 27", "December 27" or "2027-01-03". A day without a year is the next one to come, unless it has only just passed. */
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
    const justPast = (one: Temporal.PlainDate) => {
      const ago = one.until(today).days;
      return ago > 0 && ago <= MOST_DAYS;
    };
    const before = date.subtract({ years: 1 });
    if (justPast(before)) return before;
    return Temporal.PlainDate.compare(date, today) < 0 && !justPast(date)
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
          "Out for every night in these days, also one added later. The team's channel sees Out, not why",
        ),
      )
      .toJSON(),
  };
};

const saveAway: TeamHandler = (context) => {
  const now = Math.floor(Date.now() / 1000);
  const zone = clubZone(context);
  const today = local(now, zone).toPlainDate();
  const day = (id: string, like: string, after = today) => {
    const typed = String(modalValue(context.i, id)?.value ?? "");
    const read = readDay(typed, after);
    if (read) return read;
    const [other, which] = id === "from" ? ["to", "last"] : ["from", "first"];
    const kept = String(modalValue(context.i, other)?.value ?? "").trim();
    const facts = {
      typed,
      kind: "day" as const,
      like,
      ...(readDay(kept, today) && {
        kept: `Your ${which} day, ${kept.slice(0, 24)}, is still in the form`,
      }),
    };
    throw new UnreadDay(id, facts);
  };
  const from = day("from", "Dec 27");
  // The last day follows the first, also over the new year.
  const to = day("to", "Jan 3", from);
  if (Temporal.PlainDate.compare(from, today) < 0)
    throw new InputError(`${span(from, from, today)} has passed`, "from");
  if (Temporal.PlainDate.compare(to, from) < 0)
    throw new InputError("The last day is before the first", "to");
  if (from.until(to).days >= MOST_DAYS)
    throw new InputError(`Time away is ${MOST_DAYS} days at most`, "to");
  // Every night in the days, past what one list holds.
  const mine = seat(context, 500);
  if (!mine) return answerTo(context, calendarView(context));
  const sql = context.core.storage.sql;
  return context.core.storage.transactionSync(() => {
    // A spot is not given up by saving days: one question names those nights.
    const held = mine.games.filter((game) => {
      const on = local(game.starts_at, zone).toPlainDate();
      return (
        Temporal.PlainDate.compare(on, from) >= 0 &&
        Temporal.PlainDate.compare(on, to) <= 0 &&
        atStake(sql, game, mine.personId)
      );
    });
    const { out, refused } = saveTimeAway(sql, mine.who, now, {
      first: from,
      last: to,
      zone,
      games: mine.games.filter((game) => !held.includes(game)),
    });
    const away = `Away ${span(from, to, today)}`;
    const nights = `${away}. Out for ${out} ${out === 1 ? "night" : "nights"}`;
    if (held.length)
      return answerTo(
        context,
        askSpots(
          context,
          mine.personId,
          held,
          [out ? nights : away, refused].filter(Boolean).join("\n"),
        ),
      );
    return answerTo(
      context,
      calendarView(context, refused ? `${away}. ${refused}` : nights),
    );
  });
};

const cancelAway: TeamHandler = (context) => {
  const mine = seat(context);
  const trip = context.i.data?.custom_id?.split(":").at(-2);
  if (mine && trip)
    takeTimeAwayBack(context.core.storage.sql, mine.personId, trip, mine.now);
  return answerTo(context, calendarView(context, "Time away removed"));
};

export const CALENDAR_HANDLERS: Partial<Record<string, TeamHandler>> = {
  calendar: (context) => answerTo(context, calendarView(context)),
  night: (context) => show(context, context.i.data?.values?.[0] ?? ""),
  "night-in": answerNight("in"),
  "night-maybe": answerNight("maybe"),
  "night-out": answerNight("out"),
  away: openAway,
  "away-days": saveAway,
  "away-undo": cancelAway,
  trips: (context) =>
    answerTo(
      context,
      calendarView(
        context,
        undefined,
        Number(context.target.subject.replace(/^mg:/, "")),
      ),
    ),
};
