/** Next: the nearest thing, dealt one at a time, with its answer. */
import {
  ButtonBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
} from "@discordjs/builders";
import { sameDayWords } from "../../copy";
import { gameRinkPath, rinkGuideFor } from "../../core/rink-guides";
import { escapeMarkdown, webUrl } from "../../discord-layout";
import { modalValue } from "../../discord-ui";
import { textEmoji } from "../../emojis";
import { InputError } from "../../errors";
import { teamClub } from "../../pictures/club";
import { gamePicture } from "../../pictures/game";
import {
  type Answer,
  isLate,
  leavesEarly,
  takeBack,
} from "../../team/availability";
import { type CardGame, GAME_SQL, gameName, versus } from "../../team/card";
import type { TeamContext, TeamHandler } from "../../team/discord-controls";
import { spotLine } from "../../team/dm-messages";
import { DM_GAME_HANDLERS, GAME_HANDLERS } from "../../team/game-discord";
import { clashWith } from "../../team/my-games";
import { withOffer } from "../../team/offer-discord";
import { answerWithOffer, type ShownOffer } from "../../team/offer-store";
import { teamRooms } from "../../team/rink/room";
import { privatePlaceLine, roomEntry } from "../../team/rink/room-controls";
import { publishedSpot } from "../../team/roster";
import {
  type Button,
  type Buttons,
  fact,
  names,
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

type Shown = { done?: string; about?: string };

export function whoIs(context: TeamContext, gameId: string, status: Answer) {
  const people = context.core.storage.sql
    .exec<{ name: string }>(
      "SELECT people.name FROM availability JOIN people ON people.id = availability.person_id WHERE availability.game_id = ? AND availability.status = ? AND people.name <> '' ORDER BY people.name",
      gameId,
      status,
    )
    .toArray()
    .map((one) => one.name);
  return people.length ? names(people) : "";
}

/** Where the game is, the room, a clash, and late or early, as far as they are known. */
function known(context: TeamContext, mine: Seat, game: CardGame) {
  const sql = context.core.storage.sql;
  const own = mine.answers.get(game.id);
  const room = teamRooms(sql, [game.id], mine.now).get(game.id);
  const other =
    own?.status === "out"
      ? undefined
      : clashWith(sql, mine.personId, game, mine.now, mine.who.rank);
  const clash = other
    ? [sameDayWords(gameName(other), `<t:${other.starts_at}:t>`)]
    : [];
  const place = privatePlaceLine(game, room);
  return {
    clash,
    locker: room ? place.split("\n").slice(1) : [],
    all: [
      place,
      jersey(game),
      own && isLate(own.timing) && `${textEmoji("answer_late")} Running late`,
      own &&
        leavesEarly(own.timing) &&
        `${textEmoji("answer_early")} Leaves early`,
      ...clash,
    ],
  };
}

const guildId = (context: TeamContext) =>
  context.core.storage.kv.get<string>("guild-id") ?? guildOf(context);
/** The head of a game not yet answered, or of one that stands: a practice says where. */
export const nightName = (game: CardGame) =>
  game.kind === "practice" && game.rink
    ? `Practice ${weekday(game)} ${clock(game)}, ${game.rink}`
    : full(game);
/** When it starts, what to wear and where: the facts an unanswered night shows. */
export function whenAndWear(game: CardGame) {
  const worn = [jersey(game), game.kind === "practice" ? "" : game.rink]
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
export function whoLines(context: TeamContext, game: CardGame) {
  const yes = whoIs(context, game.id, "in");
  const maybe = whoIs(context, game.id, "maybe");
  return [
    yes && fact("answer_in", "In", yes),
    maybe && fact("answer_maybe", "Maybe", maybe),
  ];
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

function guide(context: TeamContext, game: CardGame) {
  if (!rinkGuideFor(game.rink)) return [];
  return [
    new ButtonBuilder()
      .setStyle(5)
      .setLabel("Rink guide")
      .setURL(webUrl(gameRinkPath(game.id), guildId(context)))
      .toJSON(),
  ];
}

/** Note and the rink guide, then what the night has beside them. */
function tools(context: TeamContext, game: CardGame) {
  const guild = guildId(context);
  const more = [
    ...(context.dm
      ? []
      : [
          press("open", `tm:game:${game.id}:gameday:${guild}`, {
            label: "Announcements & events",
          }),
        ]),
    ...(roomEntry(game, guild, context.dm) as Button[]),
  ] as unknown as Buttons;
  return [
    row([
      press("open", idOf(context, "note", game.id), { label: "Add a note" }),
      ...(guide(context, game) as unknown as Button[]),
    ] as unknown as Buttons),
    ...(more.length ? [row(more)] : []),
  ];
}

function ask(context: TeamContext, mine: Seat, game: CardGame, done?: string) {
  const own = known(context, mine, game);
  return view({
    done,
    picture: gamePicture(context.core, game),
    body: [
      text(`### ${nightName(game)}. In or out?`),
      ...lines([
        ...whenAndWear(game),
        // A locker room somebody knows is said here too; the rink is already.
        ...own.locker,
        ...own.clash,
        ...whoLines(context, game),
      ]),
      answersRow(context, game),
    ],
    ways: four(context, "next"),
  });
}

/** A game already answered: what stands, and the other answers. */
function settled(
  context: TeamContext,
  mine: Seat,
  game: CardGame,
  done?: string,
) {
  const status = mine.answers.get(game.id)?.status as Answer;
  const spot =
    status === "out"
      ? null
      : publishedSpot(context.core.storage.sql, game.id, mine.personId);
  const facts = [spot && spotLine(spot), ...known(context, mine, game).all];
  const [first, second] = (["in", "maybe", "out"] as const)
    .filter((other) => other !== status)
    .map((other) => press(other, idOf(context, `next-${other}`, game.id)));
  return view({
    done,
    picture: gamePicture(context.core, game),
    body: [
      text(
        `### ${status === "maybe" ? "You are a maybe" : `You are ${status}`}: ${nightName(game)}`,
      ),
      ...lines(facts),
      row([first as never, second as never]),
      ...tools(context, game),
    ],
    ways: four(context, "next"),
  });
}

/** Under way: where it is and his place in it, until the final. */
function started(context: TeamContext, mine: Seat, game: CardGame) {
  const spot = publishedSpot(context.core.storage.sql, game.id, mine.personId);
  const link = guide(context, game) as unknown as Button[];
  const room = roomEntry(game, guildId(context), context.dm) as Button[];
  const buttons = [...link, ...room] as unknown as Buttons;
  return view({
    picture: gamePicture(context.core, game),
    body: [
      text(
        `### Started at ${clock(game)} ${escapeMarkdown(versus(game))}${game.rink ? `, ${escapeMarkdown(game.rink)}` : ""}`,
      ),
      ...lines([spot && spotLine(spot), ...known(context, mine, game).all]),
      ...(buttons.length ? [row(buttons)] : []),
    ],
    ways: four(context, "next"),
  });
}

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
  return view({
    picture: gamePicture(context.core, game),
    body: [
      text(
        `### Moved to ${sameDay ? clock(game) : typed(game)}: ${weekday(was)} ${escapeMarkdown(versus(game))}. Still in?`,
      ),
      ...lines([
        fact("game_moved", "Was", sameDay ? clock(was) : typed(was)),
        `${textEmoji(maybe ? "answer_maybe" : "answer_in")} You are ${maybe ? "a maybe" : "in"} until you say otherwise`,
      ]),
      answersRow(context, game),
    ],
    ways: four(context, "next"),
  });
}

/** The unanswered games of the first open one's day, when there are two or more. */
const dateOf = (game: CardGame) =>
  local(game.starts_at, game.time_zone).toPlainDate().toString();
function sameNight(open: CardGame[]) {
  return open.filter((game) => open[0] && dateOf(game) === dateOf(open[0]));
}

function oneOfThem(context: TeamContext, games: CardGame[], done?: string) {
  const [first, second] = games as [CardGame, CardGame];
  const clubs = first.team_id !== second.team_id;
  const name = (game: CardGame) =>
    `${clubs ? (teamClub(context.core, game.team_id)?.name ?? versus(game)) : versus(game)}, ${clock(game)}`.slice(
      0,
      80,
    );
  return view({
    done,
    body: [
      text(`### 2 games on ${weekday(first)}. Which one do you play?`),
      ...lines([
        ...[first, second].map((game) =>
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
          look: "main",
        }),
        press("out", idOf(context, "neither", first.id), {
          label: "Neither",
        }),
      ]),
    ],
    ways: four(context, "next"),
  });
}

/** "Jan 3": the day after the last of them. */
const before = (games: CardGame[]) => {
  const last = games.at(-1) as CardGame;
  return local(last.starts_at, last.time_zone)
    .add({ days: 1 })
    .toLocaleString("en-US", { month: "short", day: "numeric" });
};
const nightsList = (games: CardGame[], emoji: "calendar" | "answer_in") =>
  text(games.map((game) => fact(emoji, day(game), what(game))).join("\n"));

/** After In for all: what was answered, and the way to take it back. */
function allAnswered(context: TeamContext, games: CardGame[]) {
  return view({
    done: `In for all ${games.length}`,
    body: [
      text(`### You are in for all ${games.length} until ${before(games)}`),
      nightsList(games, "answer_in"),
      row([
        press("undo", idOf(context, "all-undo")),
        press("open", idOf(context, "several"), {
          label: "Change some",
          look: "plain",
        }),
      ]),
    ],
    ways: four(context, "next"),
  });
}

function together(context: TeamContext, open: CardGame[], done?: string) {
  const shown = open.slice(0, 5);
  return view({
    done,
    body: [
      text(`### ${shown.length} nights to answer before ${before(shown)}`),
      nightsList(shown, "calendar"),
      row([
        press("open", idOf(context, "several"), {
          label: "Pick the games",
          look: "main",
        }),
        press("in", idOf(context, "all-in"), {
          label: `In for all ${shown.length}`,
          look: "plain",
        }),
      ]),
    ],
    ways: four(context, "next"),
  });
}

/** `about`: the game More was pressed on. */
export function nextView(context: TeamContext, { done, about }: Shown = {}) {
  const mine = seat(context);
  const ways = four(context, "next");
  if (!mine)
    return view({
      done,
      body: [
        text("### No team here yet, so no next game"),
        ...(context.dm
          ? []
          : [row([press("open", "profile:view", { label: "My profile" })])]),
      ],
      ways,
    });
  const asked = about
    ? mine.games.find((game) => game.id === about)
    : undefined;
  if (asked)
    return mine.answers.has(asked.id)
      ? settled(context, mine, asked, done)
      : ask(context, mine, asked, done);
  if (!done && mine.live && mine.answers.get(mine.live.id)?.status !== "out")
    return started(context, mine, mine.live);
  const changed = movedSince(mine);
  if (changed) return moved(context, mine, changed);
  const open = unanswered(mine);
  const night = sameNight(open);
  if (night.length > 1) return oneOfThem(context, night, done);
  if (open.length >= TOGETHER) return together(context, open, done);
  if (open[0]) return ask(context, mine, open[0], done);
  const playing = mine.games.find(
    (game) => mine.answers.get(game.id)?.status !== "out",
  );
  const last = playing ?? mine.games[0];
  if (last) return settled(context, mine, last, done);
  return view({
    done,
    body: [
      text("### No games yet"),
      row([
        press("open", idOf(context, "sub-prefs"), {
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

function respond(
  context: TeamContext,
  shown: Shown = {},
  offer: ShownOffer | null = null,
) {
  const message = nextView(context, shown);
  return answerTo(
    context,
    offer
      ? withOffer(message, context, offer, Math.floor(Date.now() / 1000))
      : message,
  );
}

const answerNext =
  (status: Answer): TeamHandler =>
  (context) => {
    const mine = seat(context);
    if (!mine) return respond(context);
    const id = gameIn(context);
    // Giving up a published spot is confirmed first, by the card's own panel.
    if (
      status !== "in" &&
      publishedSpot(context.core.storage.sql, id, mine.personId) &&
      mine.answers.get(id)?.status === "in"
    ) {
      const handler = context.dm
        ? DM_GAME_HANDLERS[status]
        : GAME_HANDLERS[status];
      if (handler)
        return handler({
          ...context,
          target: {
            scope: context.dm ? "dm" : "game",
            subject: context.dm ? `mg:${id}` : id,
            action: status,
          },
        });
    }
    const { refused, offer } = save(context, mine, [[id, status]]);
    const game = context.core.storage.sql
      .exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, id)
      .toArray()[0];
    return respond(
      context,
      {
        done:
          refused ||
          (game
            ? `${WORD[status]} on ${weekday(game)} ${clock(game)}`
            : undefined),
      },
      offer,
    );
  };

const lastAll = (context: TeamContext) => `all-in:${context.actor.id}`;

const allIn: TeamHandler = (context) => {
  const mine = seat(context);
  if (!mine) return respond(context);
  const picked = unanswered(mine).slice(0, 5);
  const { saved, refused } = save(
    context,
    mine,
    picked.map((game) => [game.id, "in"] as const),
  );
  // Pressed again, nothing is left open: the next thing is shown.
  if (!saved.length) return respond(context, { done: refused || undefined });
  context.core.storage.kv.put(lastAll(context), { ids: saved, at: mine.now });
  if (refused) return respond(context, { done: refused });
  return answerTo(
    context,
    allAnswered(
      context,
      picked.filter((game) => saved.includes(game.id)),
    ),
  );
};

const allUndo: TeamHandler = (context) => {
  const mine = seat(context);
  const last = context.core.storage.kv.get<{ ids: string[]; at: number }>(
    lastAll(context),
  );
  if (!mine || !last) return respond(context);
  context.core.storage.kv.delete(lastAll(context));
  const taken = takeBack(
    context.core.storage.sql,
    mine.personId,
    last.ids,
    last.at,
    mine.now,
  );
  return respond(context, {
    done: taken ? `Taken back for ${taken}` : undefined,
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
    const { refused, offer } = save(
      context,
      mine,
      night.map(
        (one) => [one.id, one.id === game.id ? chosen : "out"] as const,
      ),
    );
    return respond(
      context,
      {
        done:
          refused ||
          (chosen === "in"
            ? `In on ${weekday(game)} ${clock(game)}`
            : `Out on ${weekday(game)}`),
      },
      offer,
    );
  };

/** Pick the games: one list to be in, one to be out. */
const several: TeamHandler = (context) => {
  const games = seat(context)?.games.slice(0, 25) ?? [];
  if (!games.length) return respond(context);
  const list = (id: string, label: string, hint: string, status: Answer) =>
    new LabelBuilder()
      .setLabel(label)
      .setDescription(hint)
      .setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId(id)
          .setRequired(false)
          .setMinValues(0)
          .setMaxValues(games.length)
          .addOptions(
            games.map((game) => ({
              label: `${day(game)}, ${clock(game)} ${versus(game)}`.slice(
                0,
                100,
              ),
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
  const { saved, refused } = save(context, mine, [
    ...yes.map((id) => [id, "in"] as const),
    ...no.map((id) => [id, "out"] as const),
  ]);
  return respond(context, {
    done: refused || (saved.length ? `Saved ${saved.length}` : undefined),
  });
};

export const NEXT_HANDLERS: Partial<Record<string, TeamHandler>> = {
  next: (context) => respond(context),
  "next-in": answerNext("in"),
  "next-maybe": answerNext("maybe"),
  "next-out": answerNext("out"),
  "all-in": allIn,
  "all-undo": allUndo,
  "one-of": oneOf("in"),
  neither: oneOf("out"),
  several,
  "several-submit": severalSubmit,
};
