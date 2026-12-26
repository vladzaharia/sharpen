/** Next: the nearest thing, dealt one at a time, with its answer. */

import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
} from "@discordjs/builders";
import {
  counted,
  inWord,
  sameDayWords,
  waitlistLine,
  yesWords,
} from "../../copy";
import { dateLabel, today } from "../../core/game-clock";
import { gameRinkPath, rinkGuideFor } from "../../core/rink-guides";
import { escapeMarkdown, webUrl } from "../../discord-layout";
import { modalValue } from "../../discord-ui";
import { type EmojiName, textEmoji } from "../../emojis";
import { InputError } from "../../errors";
import { nameOf, numberOf } from "../../people/facts";
import { teamClub } from "../../pictures/club";
import {
  clashPicture,
  gamePicture,
  movedPicture,
  yoursPicture,
} from "../../pictures/game";
import { currentCa } from "../../team/alerts";
import {
  type Answer,
  isLate,
  leavesEarly,
  takeBack,
} from "../../team/availability";
import { type CardGame, GAME_SQL, gameName, versus } from "../../team/card";
import type { TeamContext, TeamHandler } from "../../team/discord-controls";
import { type DmGame, dmSubject, spotLine } from "../../team/dm-messages";
import { gameDuties } from "../../team/duties";
import {
  type AskedSpots,
  askSpots,
  atStake,
  DM_GAME_HANDLERS,
  dutyFact,
  GAME_HANDLERS,
  lineOf,
  nightNames,
  spotsKey,
} from "../../team/game-discord";
import { joinUnder } from "../../team/join-discord";
import { clashWith } from "../../team/my-games";
import { planOf } from "../../team/night-dm";
import { leagueOnly } from "../../team/night-goals";
import { withSharpening } from "../../team/offer-discord";
import { answerWithOffer, type ShownOffer } from "../../team/offer-store";
import { personOf } from "../../team/positions";
import { dmBlocked } from "../../team/profile";
import { resultGame, scoreWords } from "../../team/result";
import { teamRooms } from "../../team/rink/room";
import { privatePlaceLine, roomEntry } from "../../team/rink/room-controls";
import { publishedSpot } from "../../team/roster";
import { currentSeason, gameStats, myStats } from "../../team/stats";
import { lineFact } from "../../team/ticket/answers";
import { wordsAlone } from "../../team/ticket/buttons";
import { faceOf } from "../../team/ticket/night";
import { waitlistPlace } from "../../team/waitlist";
import { whoIsIn } from "../../team/whos-in";
import { whoFacts } from "../../team/whos-in-discord";
import {
  type Button,
  type Buttons,
  cut,
  fact,
  line,
  type Part,
  press,
  row,
  text,
  view,
} from "../parts";
import {
  answerTo,
  clock,
  day,
  four,
  guildOf,
  idOf,
  jersey,
  local,
  type Seat,
  seat,
  typed,
  weekday,
  what,
} from "./private";

/** From this many unanswered nights they are dealt together. */
const TOGETHER = 3;
const WORD: Record<Answer, string> = { in: "In", maybe: "Maybe", out: "Out" };
const full = (game: CardGame) => `${weekday(game)} ${what(game)}`;
const unanswered = (mine: Seat) =>
  mine.games.filter((game) => !mine.answers.has(game.id));

/** `mark`: the answer a press saved, said by its own emoji. */
import { hasNews } from "../../team/game-extras";

type Shown = {
  done?: string;
  about?: string;
  mark?: EmojiName;
  /** The sharpening offer this press made. */
  offer?: ShownOffer | null;
};
const MARK: Record<Answer, EmojiName> = {
  in: "answer_in",
  maybe: "answer_maybe",
  out: "answer_out",
};

/** Where the game is, the room, a clash, and late or early, as far as they are known. */
function known(context: TeamContext, mine: Seat, game: CardGame) {
  const sql = context.core.storage.sql;
  const own = mine.answers.get(game.id);
  const room = teamRooms(sql, [game.id], mine.now).get(game.id);
  const other =
    own?.status === "out"
      ? undefined
      : clashWith(sql, mine.personId, game, mine.now, mine.who.rank);
  const clash = other ? [sameDayWords(gameName(other), clock(other))] : [];
  const place = privatePlaceLine(game, room);
  const rest = [
    own && isLate(own.timing) && `${textEmoji("answer_late")} Running late`,
    own &&
      leavesEarly(own.timing) &&
      `${textEmoji("answer_early")} Leaves early`,
    ...clash,
  ];
  return {
    clash,
    rest,
    // Said only once somebody knows the room.
    locker: room?.label ? place.split("\n").slice(1) : [],
  };
}

const guildId = (context: TeamContext) =>
  context.core.storage.kv.get<string>("guild-id") ?? guildOf(context);
/** The head of a game not yet answered, or of one that stands: a practice says where. */
export const nightName = (game: CardGame) =>
  game.kind === "practice" && game.rink
    ? `Practice ${weekday(game)} ${clock(game)}, ${escapeMarkdown(game.rink)}`
    : full(game);
/** When it starts, what to wear and where: the facts an unanswered night shows. A picture says the rink itself. */
export function whenAndWear(game: CardGame, pictured = false) {
  const worn = [
    jersey(game),
    pictured || game.kind === "practice" ? "" : escapeMarkdown(game.rink),
  ]
    .filter(Boolean)
    .join(", ");
  return [
    fact(
      "clock",
      game.kind === "practice" ? "On the ice" : "Puck drop",
      typed(game),
    ),
    worn &&
      (game.jersey === "dark"
        ? `${textEmoji("jersey_dark")} ${worn}`
        : game.jersey === "light"
          ? `${textEmoji("jersey_light")} ${worn}`
          : fact("venue", "Rink", worn)),
  ];
}
/** Who is in, in the ticket's own lines. */
export function whoLines(context: TeamContext, game: CardGame, mine: Seat) {
  const who = whoIsIn(context.core.storage.sql, game.id, mine.personId);
  return whoFacts(who).map((one) =>
    typeof one === "string" ? one : one && fact(...one),
  );
}
const lines = (facts: unknown[]) => {
  const kept = facts.filter(Boolean);
  return kept.length ? [text(kept.join("\n"))] : [];
};
const answersRow = (context: TeamContext, game: CardGame) =>
  row([
    press("in", idOf(context, "next-in", game.id)),
    press("maybe", idOf(context, "next-maybe", game.id)),
    press("out", idOf(context, "next-out", game.id)),
  ]);

/** What a night has beside its answers: what the team wrote about it, and the room. */
export function nightRow(context: TeamContext, game: CardGame) {
  const guild = guildId(context);
  const more = [
    ...(!context.dm &&
    hasNews(context.core.storage.sql, game.team_id, game.id, context.actor.id)
      ? [press("news", `tm:game:${game.id}:gameday:${guild}`)]
      : []),
    // The room is for the ice to come: a game that is over offers no way in.
    ...(game.ends_at > Date.now() / 1000
      ? (roomEntry(game, guild, context.dm) as Button[])
      : []),
  ] as unknown as Buttons;
  return more.length ? [row(more)] : [];
}

/** "Line 2: with Rae and Tay", else what his published place says. */
function placed(context: TeamContext, mine: Seat, game: CardGame) {
  const sql = context.core.storage.sql;
  const spot = publishedSpot(sql, game.id, mine.personId);
  const line = lineOf(sql, game.id, mine.personId);
  const shown = line && lineFact(line);
  return {
    line,
    facts: [shown ? fact(...shown) : spot && spotLine(spot)],
  };
}

function guide(context: TeamContext, game: CardGame) {
  return rinkGuideFor(game.rink)
    ? [press("guide", webUrl(gameRinkPath(game.id), guildId(context)))]
    : [];
}

function ask(
  context: TeamContext,
  mine: Seat,
  game: CardGame,
  { done, mark }: Shown,
) {
  const own = known(context, mine, game);
  const picture = gamePicture(context.core, game);
  return view({
    done,
    mark,
    picture,
    body: [
      text(`### ${nightName(game)}. In or out?`),
      ...lines([
        ...whenAndWear(game, !!picture),
        // A locker room somebody knows is said here too; the rink is already.
        ...own.locker,
        ...own.clash,
        ...whoLines(context, game, mine),
      ]),
      ...lastGame(context, mine),
      answersRow(context, game),
    ],
    ways: wordsAlone(four(context, "next")),
  });
}

/** His own ticket's picture: his sweater and his place. */
export function ownPicture(
  context: TeamContext,
  mine: Seat,
  game: CardGame,
  line: ReturnType<typeof lineOf>,
) {
  const sql = context.core.storage.sql;
  const goalie = publishedSpot(sql, game.id, mine.personId)?.slot.startsWith(
    "G",
  );
  return yoursPicture(context.core, game, {
    who: nameOf(sql, mine.personId),
    number: numberOf(sql, mine.personId, game.team_id) || undefined,
    word: line
      ? `${line.pair ? "Pair" : "Line"} ${line.number}`
      : goalie
        ? "In goal"
        : yesWords(waitlistPlace(sql, game.id, mine.personId), "You are in"),
    room: teamRooms(sql, [game.id], mine.now).get(game.id)?.label ?? undefined,
  });
}

/** A game already answered: their own ticket, with the way to take the answer back. */
function settled(
  context: TeamContext,
  mine: Seat,
  game: CardGame,
  { done, mark }: Shown,
) {
  const sql = context.core.storage.sql;
  const status = mine.answers.get(game.id)?.status as Answer;
  const out = status === "out";
  const place = out
    ? { line: undefined, facts: [] }
    : placed(context, mine, game);
  const own = known(context, mine, game);
  const planned = !out && planOf(context.core, game as DmGame, mine.personId);
  const at = place.line;
  const head = at
    ? `You are on ${at.pair ? "Pair" : "Line"} ${at.number}`
    : status === "maybe"
      ? "You are a maybe"
      : status === "in"
        ? yesWords(waitlistPlace(sql, game.id, mine.personId), "You are in")
        : "You are out";
  const picture =
    status === "in"
      ? ownPicture(context, mine, game, at)
      : gamePicture(context.core, game);
  return view({
    done,
    mark,
    picture,
    body: [
      text(`### ${head}: ${nightName(game)}`),
      ...lines([
        ...place.facts,
        ...(out
          ? []
          : gameDuties(sql, game.id)
              .filter((one) => one.personId === mine.personId)
              .map((one) =>
                fact(dutyFact(one.duty)[0], "", dutyFact(one.duty)[1]),
              )),
        whenAndWear(game, !!picture)[1],
        ...own.locker,
        ...own.rest,
      ]),
      ...lastGame(context, mine),
      row([
        ...(status === "in"
          ? [press("drop", idOf(context, "next-out", game.id))]
          : [
              press("in", idOf(context, "next-in", game.id)),
              ...(out
                ? []
                : [press("out", idOf(context, "next-out", game.id))]),
            ]),
        press("note", idOf(context, "note", game.id)),
        ...(planned ? [planned] : []),
        ...guide(context, game),
      ] as unknown as Buttons),
    ],
    ways: wordsAlone(four(context, "next")),
  });
}

/** Under way: where it is and his place in it, until the final. */
function started(context: TeamContext, mine: Seat, game: CardGame) {
  const own = known(context, mine, game);
  const buttons = guide(context, game) as unknown as Buttons;
  const picture = faceOf(context.core, game, "started", "", "");
  return view({
    picture,
    body: [
      text(
        `### ${escapeMarkdown(cut(`Started at ${clock(game)} ${versus(game)}`, 60))}`,
      ),
      ...lines([
        ...placed(context, mine, game).facts,
        whenAndWear(game, !!picture)[1],
        ...own.locker,
        ...own.rest,
      ]),
      ...(buttons.length ? [row(buttons)] : []),
    ],
    ways: wordsAlone(four(context, "next")),
  });
}

/** Their newest game that is over, in one line with the score. */
function lastGame(context: TeamContext, mine: Seat): Part[] {
  const sql = context.core.storage.sql;
  const last = sql
    .exec<{ id: string }>(
      `SELECT games.id FROM games JOIN teams ON teams.id = games.team_id JOIN availability ON availability.game_id = games.id AND availability.person_id = ? AND availability.status = 'in' WHERE games.status IN ('final', 'forfeit') AND games.goals_for IS NOT NULL AND games.goals_against IS NOT NULL AND games.archived_at IS NULL AND teams.archived_at IS NULL ORDER BY games.starts_at DESC, games.id LIMIT 1`,
      mine.personId,
    )
    .toArray()[0];
  const game = last && resultGame(sql, last.id);
  const score = game && scoreWords(game);
  if (!score) return [];
  const against = game.opponent
    ? ` against ${escapeMarkdown(game.opponent)}`
    : "";
  return [
    {
      type: 9,
      components: [
        {
          type: 10,
          content: fact("stats", "Your last game", `${score.text}${against}`),
        },
      ],
      accessory: press("mine", idOf(context, "stats")),
    } as Part,
  ];
}

/** Just played: the score, their part, the room and what comes next. */
function played(context: TeamContext, mine: Seat, game: CardGame) {
  const sql = context.core.storage.sql;
  const result = resultGame(sql, game.id);
  const score = result && scoreWords(result);
  const goals =
    gameStats(leagueOnly(sql), game.id).skaters.find(
      (one) => one.personId === mine.personId,
    )?.g ?? 0;
  const season = myStats(leagueOnly(sql), mine.personId, {
    teamId: game.team_id,
    seasonId: currentSeason(sql, game.team_id),
  });
  const next = mine.games[0];
  const open = next && !mine.answers.has(next.id);
  const said = next && mine.answers.get(next.id)?.status;
  const short = next && weekday(next);
  const nextSaid =
    said === "in"
      ? yesWords(
          waitlistPlace(sql, next?.id ?? "", mine.personId),
          "You are in",
        )
      : said
        ? `You are ${said}`
        : "You have not answered";
  const head = !score
    ? `Played ${full(game)}`
    : goals
      ? `${counted(goals, "goal")} in the ${result.goals_for}–${result.goals_against} ${score.outcome === "Won" ? "win" : score.outcome === "Lost" ? "loss" : "game"}`
      : `${score.text} ${game.opponent ? `against ${escapeMarkdown(game.opponent)}` : escapeMarkdown(versus(game))}`;
  const answer = (status: Answer) =>
    press(status, idOf(context, `next-${status}`, next?.id), {
      label: `${WORD[status]} ${short}`,
    });
  return view({
    body: [
      text(`### ${head}`),
      ...lines([
        season.games &&
          fact(
            "stats",
            "Season",
            `${counted(season.goals, "goal")}, ${counted(season.assists, "assist")} in ${counted(season.games, "game")}`,
          ),
        ...known(context, mine, game).locker,
        next &&
          fact("calendar", "Next game", `${short} ${what(next)}. ${nextSaid}`),
      ]),
      ...(open ? [row([answer("in"), answer("maybe"), answer("out")])] : []),
      ...nightRow(context, game),
    ],
    ways: wordsAlone(four(context, "next")),
  });
}

/** Tonight's answered game outranks the one before it. */
const tonight = (mine: Seat) => {
  const next = mine.games[0];
  return (
    !!next &&
    mine.answers.has(next.id) &&
    dateOf(next) === local(mine.now, next.time_zone).toPlainDate().toString()
  );
};

/** A game he is in or a maybe for, moved since he said so. */
const movedSince = (mine: Seat) =>
  mine.games.find((game) => {
    const own = mine.answers.get(game.id);
    return (
      own &&
      own.status !== "out" &&
      game.previous_starts_at &&
      game.previous_starts_at !== game.starts_at &&
      (game.moved_at ?? 0) > own.set_at
    );
  });

function moved(context: TeamContext, mine: Seat, game: CardGame) {
  const was = { ...game, starts_at: game.previous_starts_at as number };
  const sameDay =
    local(was.starts_at, game.time_zone).toPlainDate().toString() ===
    local(game.starts_at, game.time_zone).toPlainDate().toString();
  const maybe = mine.answers.get(game.id)?.status === "maybe";
  const place = waitlistPlace(context.core.storage.sql, game.id, mine.personId);
  return view({
    picture: movedPicture(context.core, game),
    body: [
      text(
        `### Moved to ${sameDay ? clock(game) : typed(game)}: ${weekday(was)} ${escapeMarkdown(versus(game))}. Still ${maybe ? "maybe" : "in"}?`,
      ),
      ...lines([
        fact("game_moved", "Was", sameDay ? clock(was) : typed(was)),
        place && !maybe
          ? `${textEmoji("answer_in")} ${yesWords(place)}`
          : `${textEmoji(maybe ? "answer_maybe" : "answer_in")} You are ${maybe ? "a maybe" : "in"} until you say otherwise`,
      ]),
      answersRow(context, game),
    ],
    ways: wordsAlone(four(context, "next")),
  });
}

/** The unanswered games of the first open one's day, when there are two or more. */
const dateOf = (game: CardGame) =>
  local(game.starts_at, game.time_zone).toPlainDate().toString();
function sameNight(open: CardGame[]) {
  return open.filter((game) => open[0] && dateOf(game) === dateOf(open[0]));
}

function oneOfThem(
  context: TeamContext,
  games: CardGame[],
  { done, mark }: Shown,
) {
  const [first, second] = games as [CardGame, CardGame];
  const clubs = first.team_id !== second.team_id;
  const name = (game: CardGame) =>
    `${clubs ? (teamClub(context.core, game.team_id)?.name ?? versus(game)) : versus(game)}, ${clock(game)}`.slice(
      0,
      80,
    );
  const picture = clubs ? clashPicture(context.core, first, second) : undefined;
  return view({
    done,
    mark,
    picture,
    body: [
      text(`### 2 games on ${weekday(first)}. Which one do you play?`),
      ...lines([
        // The picture says the two; without it, lines do.
        ...(picture ? [] : [first, second]).map((game) =>
          fact("calendar", clock(game), escapeMarkdown(versus(game))),
        ),
        clubs &&
          `${textEmoji("answer_out")} The other club gets your Out with it`,
      ]),
      row([
        press("in", idOf(context, "one-of", first.id), {
          label: name(first),
          look: "main",
        }),
        press("in", idOf(context, "one-of", second.id), {
          label: name(second),
          look: "plain",
        }),
        press("out", idOf(context, "neither", first.id), {
          label: "Neither",
        }),
      ]),
    ],
    ways: wordsAlone(four(context, "next")),
  });
}

/** "Jan 3": the day after the last of them. */
const before = (games: CardGame[]) => {
  const last = games.at(-1) as CardGame;
  return dateLabel(
    local(last.starts_at, last.time_zone).add({ days: 1 }),
    today(),
  );
};
const nightsList = (
  games: CardGame[],
  emoji: "calendar" | "answer_in",
  places?: ReadonlyMap<string, number | null>,
) =>
  text(
    games
      .map((game) => {
        const place = places?.get(game.id);
        return place
          ? fact("waitlist", day(game), `${what(game)}. ${waitlistLine(place)}`)
          : fact(emoji, day(game), what(game));
      })
      .join("\n"),
  );

/** After In for all: what was answered, and the way to take it back. */
function allAnswered(
  context: TeamContext,
  personId: string,
  games: CardGame[],
) {
  const sql = context.core.storage.sql;
  const places = new Map(
    games.map((game) => [game.id, waitlistPlace(sql, game.id, personId)]),
  );
  const playing = games.filter((game) => !places.get(game.id)).length;
  const all = playing === games.length;
  const count = all ? `all ${playing}` : `${playing} of ${games.length}`;
  return view({
    done: playing
      ? `In for ${count}`
      : `On the waitlist for all ${games.length}`,
    mark: playing ? "answer_in" : "waitlist",
    body: [
      text(
        playing
          ? `### You are in for ${count} until ${before(games)}`
          : `### You are on the waitlist for all ${games.length} until ${before(games)}`,
      ),
      nightsList(games, "answer_in", places),
      row([
        press("undo", idOf(context, "all-undo")),
        press("open", idOf(context, "several"), {
          label: "Change some",
          look: "plain",
        }),
      ]),
    ],
    ways: wordsAlone(four(context, "next")),
  });
}

function together(
  context: TeamContext,
  open: CardGame[],
  { done, mark }: Shown,
) {
  const shown = open.slice(0, 5);
  return view({
    done,
    mark,
    body: [
      text(`### ${shown.length} nights to answer before ${before(shown)}`),
      nightsList(shown, "calendar"),
      row([
        press("open", idOf(context, "several"), {
          label: "Pick the games",
          look: "main",
        }),
        press("in", idOf(context, "all-in", shown.at(-1)?.id), {
          label: `In for all ${shown.length}`,
          look: "plain",
        }),
      ]),
    ],
    ways: wordsAlone(four(context, "next")),
  });
}

/** The sharpening of the game a view is about stands under it, however Next was opened. */
function underIt(
  context: TeamContext,
  message: ReturnType<typeof view>,
  shown: Shown,
  ...games: (CardGame | undefined)[]
) {
  const now = Math.floor(Date.now() / 1000);
  return withSharpening(message, context, games, shown.offer ?? null, now);
}

/** While direct messages are closed, Next says so above the game until one gets through. */
function sayClosed(context: TeamContext, message: ReturnType<typeof view>) {
  const { sql } = context.core.storage;
  const mine = seat(context);
  const person = personOf(sql, context.actor.id);
  if (!person || !dmBlocked(sql, person)) return message;
  const teamId = mine?.games[0]?.team_id;
  const captain = teamId
    ? currentCa(context.core, teamId).find((one) => one.rank === "captain")
    : undefined;
  const who =
    captain && captain.personId !== person
      ? escapeMarkdown(cut(captain.name.split(" ")[0] ?? ""))
      : "Your team";
  const shut = [
    text(
      `${textEmoji("dm_blocked")} **Your direct messages are closed to Sharpen**`,
    ),
    text(
      `${who} cannot reach you when a game moves. Open the server's name, Privacy Settings, and allow direct messages`,
    ),
    row([press("again", idOf(context, "testdm"))]),
    line,
  ];
  return {
    ...message,
    components: [...shut, ...(message.components as object[])],
  } as typeof message;
}

/** Next, for the button, the command and after an answer. `about`: the game an older message was about. */
export function nextView(context: TeamContext, shown: Shown = {}) {
  return sayClosed(context, nextAt(context, shown));
}

function nextAt(context: TeamContext, shown: Shown) {
  const { done, about } = shown;
  const mine = seat(context);
  const ways = wordsAlone(four(context, "next"));
  if (!mine) {
    const join = joinUnder(context);
    const buttons = [
      ...(join.button ? [join.button] : []),
      ...(context.dm
        ? []
        : [press("open", "profile:view", { label: "My profile" })]),
    ] as const;
    return view({
      done,
      body: [
        text("### No team here yet, so no next game"),
        ...(join.say ? [text(join.say)] : []),
        ...(buttons.length ? [row(buttons as Buttons)] : []),
      ],
      ways,
    });
  }
  const asked = about
    ? mine.games.find((game) => game.id === about)
    : undefined;
  const under = (message: ReturnType<typeof view>, ...games: CardGame[]) =>
    underIt(context, message, shown, ...games);
  if (asked)
    return under(
      mine.answers.has(asked.id)
        ? settled(context, mine, asked, shown)
        : ask(context, mine, asked, shown),
      asked,
    );
  if (!done && mine.live && mine.answers.get(mine.live.id)?.status !== "out")
    return started(context, mine, mine.live);
  const changed = movedSince(mine);
  if (changed) return under(moved(context, mine, changed), changed);
  if (!done && mine.played && !tonight(mine))
    return under(played(context, mine, mine.played), ...mine.games.slice(0, 1));
  const open = unanswered(mine);
  const night = sameNight(open);
  if (night.length > 1)
    return under(oneOfThem(context, night, shown), ...night);
  if (open.length >= TOGETHER)
    return under(together(context, open, shown), ...open.slice(0, 5));
  if (open[0]) return under(ask(context, mine, open[0], shown), open[0]);
  const playing = mine.games.find(
    (game) => mine.answers.get(game.id)?.status !== "out",
  );
  const last = playing ?? mine.games[0];
  if (last) return under(settled(context, mine, last, shown), last);
  return view({
    done,
    body: [
      text("### No games yet"),
      ...lastGame(context, mine),
      row([
        press("subs", idOf(context, "sub-prefs"), {
          label: "Get asked to sub",
        }),
      ]),
    ],
    ways,
  });
}

/** Saves the player's own answer to each game; the first refusal is returned in words. */
function save(
  context: TeamContext,
  mine: Seat,
  picks: readonly (readonly [string, Answer])[],
) {
  const saved: string[] = [];
  let refused = "";
  let offer: ShownOffer | null = null;
  for (const [gameId, status] of picks) {
    try {
      const result = answerWithOffer(context.core.storage, mine.who, mine.now, {
        gameId,
        status,
        ...(context.dm ? { source: "dm" as const } : {}),
      });
      // Saying the same again after a move settles the question.
      if (!result.changed)
        context.core.storage.sql.exec(
          "UPDATE availability SET set_at = ? WHERE game_id = ? AND person_id = ?",
          mine.now,
          gameId,
          mine.personId,
        );
      offer ??= result.offer;
      saved.push(gameId);
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      refused = error.message;
    }
  }
  return { saved, refused, offer };
}

const gameIn = (context: TeamContext) =>
  context.target.subject.replace(/^mg:/, "");

const respond = (context: TeamContext, shown: Shown = {}) =>
  answerTo(context, nextView(context, shown));

/** Out or Maybe would give up a spot, in the lines or ahead of a queue: the game card's own question instead. */
export function askFirst(
  context: TeamContext,
  mine: Seat,
  id: string,
  status: Answer,
) {
  if (status === "in" || mine.answers.get(id)?.status !== "in") return;
  const game = context.core.storage.sql
    .exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, id)
    .toArray()[0];
  if (!game || !atStake(context.core.storage.sql, game, mine.personId)) return;
  const handler = context.dm ? DM_GAME_HANDLERS[status] : GAME_HANDLERS[status];
  return handler?.({
    ...context,
    target: {
      scope: context.dm ? "dm" : "game",
      subject: context.dm ? `mg:${id}` : id,
      action: status,
    },
  });
}

const answerNext =
  (status: Answer): TeamHandler =>
  (context) => {
    const mine = seat(context);
    if (!mine) return respond(context);
    const id = gameIn(context);
    const asked = askFirst(context, mine, id, status);
    if (asked) return asked;
    const { refused, offer } = save(context, mine, [[id, status]]);
    const game = context.core.storage.sql
      .exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, id)
      .toArray()[0];
    return respond(context, {
      done:
        refused ||
        (game
          ? `${status === "in" ? inWord(waitlistPlace(context.core.storage.sql, game.id, mine.personId)) : WORD[status]} on ${weekday(game)} ${clock(game)}`
          : undefined),
      mark: refused ? undefined : MARK[status],
      offer,
    });
  };

const lastAll = (context: TeamContext) => `all-in:${context.actor.id}`;

const allIn: TeamHandler = (context) => {
  const mine = seat(context);
  if (!mine) return respond(context);
  // Only up to the last night the view showed: pressed again, no unseen one.
  const last = context.i.data?.custom_id?.split(":").at(-2);
  const end = mine.games.findIndex((game) => game.id === last);
  const picked = unanswered(mine)
    .filter((game) => mine.games.indexOf(game) <= end)
    .slice(0, 5);
  const { saved, refused, offer } = save(
    context,
    mine,
    picked.map((game) => [game.id, "in"] as const),
  );
  // Pressed again, nothing is left open: the next thing is shown.
  if (!saved.length) return respond(context, { done: refused || undefined });
  context.core.storage.kv.put(lastAll(context), { ids: saved, at: mine.now });
  if (refused) return respond(context, { done: refused, offer });
  const answered = picked.filter((game) => saved.includes(game.id));
  return answerTo(
    context,
    underIt(
      context,
      allAnswered(context, mine.personId, answered),
      { offer },
      ...answered,
    ),
  );
};

const allUndo: TeamHandler = (context) => {
  const mine = seat(context);
  const last = context.core.storage.kv.get<{ ids: string[]; at: number }>(
    lastAll(context),
  );
  if (!mine || !last) return respond(context);
  const done = context.core.storage.transactionSync(() => {
    context.core.storage.kv.delete(lastAll(context));
    // A spot that came with it since, in the lines or ahead of a queue, stays.
    const kept = mine.games.filter(
      (game) =>
        last.ids.includes(game.id) &&
        atStake(context.core.storage.sql, game, mine.personId),
    );
    const taken = takeBack(
      context.core.storage.sql,
      mine.personId,
      last.ids.filter((id) => !kept.some((game) => game.id === id)),
      last.at,
      mine.now,
    );
    return [
      taken && `Taken back for ${taken}`,
      kept.length && `Still in for ${nightNames(kept)}`,
    ]
      .filter(Boolean)
      .join("\n");
  });
  return respond(context, { done: done || undefined });
};

/** What the last question asked about, and which button of its own was pressed. */
function askedSpots(context: TeamContext) {
  const held = context.core.storage.kv.get<AskedSpots>(spotsKey(context));
  return held?.token === gameIn(context) ? held : undefined;
}

/** "Drop out" under a question that names several games: each still In is answered Out, once. */
const giveUpSpots: TeamHandler = (context) => {
  const mine = seat(context, 500);
  if (!mine) return respond(context);
  const done = context.core.storage.transactionSync(() => {
    const held = askedSpots(context);
    if (!held || held.done) return held?.done;
    const named = mine.games.filter((game) => held.ids.includes(game.id));
    const { saved, refused } = save(
      context,
      mine,
      named
        .filter((game) => mine.answers.get(game.id)?.status === "in")
        .map((game) => [game.id, "out"] as const),
    );
    const out = named.filter(
      (game) =>
        saved.includes(game.id) || mine.answers.get(game.id)?.status === "out",
    );
    const said =
      [out.length && `Out on ${nightNames(out)}`, refused]
        .filter(Boolean)
        .join("\n") || "Nothing was changed";
    context.core.storage.kv.put(spotsKey(context), { ...held, done: said });
    return said;
  });
  return respond(context, { done });
};

/** "Stay in": nothing is written, and it says what stands. */
const keepSpots: TeamHandler = (context) => {
  const mine = seat(context, 500);
  const held = askedSpots(context);
  const kept =
    mine?.games.filter(
      (game) =>
        held?.ids.includes(game.id) &&
        mine.answers.get(game.id)?.status === "in",
    ) ?? [];
  return respond(context, {
    done: kept.length ? `You're still in on ${nightNames(kept)}` : undefined,
  });
};

/** One of the games on a night: In for it, Out for the others. Neither: Out for all. */
const oneOf =
  (chosen: Answer): TeamHandler =>
  (context) => {
    const mine = seat(context);
    if (!mine) return respond(context);
    const open = unanswered(mine);
    const at = open.findIndex((game) => game.id === gameIn(context));
    // Pressed twice, or after the night was answered elsewhere: nothing changes.
    if (at < 0) return respond(context);
    const game = open[at] as CardGame;
    const night = open.filter((other) => dateOf(other) === dateOf(game));
    return context.core.storage.transactionSync(() => {
      // In first: when it is refused, the other games stay as they are.
      const first =
        chosen === "in"
          ? save(context, mine, [[game.id, chosen]])
          : { refused: "", offer: null };
      if (first.refused)
        return respond(context, { done: first.refused, offer: first.offer });
      const rest = night.filter((one) => chosen !== "in" || one.id !== game.id);
      const held = rest.filter((one) =>
        atStake(context.core.storage.sql, one, mine.personId),
      );
      const { refused, offer } = save(
        context,
        mine,
        rest
          .filter((one) => !held.includes(one))
          .map((one) => [one.id, "out"] as const),
      );
      const done =
        refused ||
        (chosen === "in"
          ? `${inWord(waitlistPlace(context.core.storage.sql, game.id, mine.personId))} on ${weekday(game)} ${clock(game)}`
          : `Out on ${weekday(game)}`);
      if (held.length)
        return answerTo(
          context,
          askSpots(
            context,
            mine.personId,
            held,
            chosen === "in" ? done : undefined,
          ),
        );
      return respond(context, {
        done,
        mark: refused ? undefined : MARK[chosen],
        offer: first.offer ?? offer,
      });
    });
  };

/** Pick the games: one list to be in, one to be out. */
const several: TeamHandler = (context) => {
  const mine = seat(context);
  const games = mine?.games.slice(0, 25) ?? [];
  if (!games.length) return respond(context);
  const list = (id: string, label: string, hint: string, status: Answer) =>
    new LabelBuilder().setLabel(label).setStringSelectMenuComponent(
      new StringSelectMenuBuilder()
        .setCustomId(id)
        .setPlaceholder(hint)
        .setRequired(false)
        .setMinValues(0)
        .setMaxValues(games.length)
        .addOptions(
          games.map((game) => ({
            label: `${day(game)}, ${clock(game)} ${versus(game)}`.slice(0, 100),
            value: game.id,
            default: seat(context)?.answers.get(game.id)?.status === status,
          })),
        ),
    );
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(idOf(context, "several-submit"))
      .setTitle("Pick the games")
      .addLabelComponents(
        list("yes", "In", "Nights you play", "in"),
        list("no", "Out", "Nights you miss", "out"),
      )
      .toJSON(),
  };
};

const severalSubmit: TeamHandler = (context) => {
  const mine = seat(context);
  if (!mine) return respond(context);
  const chosen = (id: string) =>
    (modalValue(context.i, id)?.values ?? []).map(String);
  const yes = chosen("yes");
  const no = chosen("no");
  const both = mine.games.find(
    (game) => yes.includes(game.id) && no.includes(game.id),
  );
  if (both)
    return respond(context, {
      done: `${full(both)} is in both lists. Nothing was saved`,
    });
  return context.core.storage.transactionSync(() => {
    // A spot is not given up by a list: the others are saved, then one question asks.
    const held = mine.games.filter(
      (game) =>
        no.includes(game.id) &&
        atStake(context.core.storage.sql, game, mine.personId),
    );
    const { saved, refused } = save(context, mine, [
      ...yes.map((id) => [id, "in"] as const),
      ...no
        .filter((id) => !held.some((game) => game.id === id))
        .map((id) => [id, "out"] as const),
    ]);
    const done = [saved.length && `Saved ${saved.length}`, refused]
      .filter(Boolean)
      .join("\n");
    if (held.length)
      return answerTo(context, askSpots(context, mine.personId, held, done));
    return respond(context, { done: done || undefined });
  });
};

export const NEXT_HANDLERS: Partial<Record<string, TeamHandler>> = {
  next: (context) => respond(context),
  // From the evening's own message: that game, whatever else is still to answer.
  more: (context) =>
    respond(context, { about: dmSubject(context.target.subject).id }),
  "next-in": answerNext("in"),
  "next-maybe": answerNext("maybe"),
  "next-out": answerNext("out"),
  "all-in": allIn,
  "all-undo": allUndo,
  "one-of": oneOf("in"),
  neither: oneOf("out"),
  several,
  "several-submit": severalSubmit,
  "give-up": giveUpSpots,
  "keep-spots": keepSpots,
};
