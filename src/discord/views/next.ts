/** Next: the nearest thing, dealt one at a time, with its answer. */
import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
} from "@discordjs/builders";
import { escapeMarkdown } from "../../discord-layout";
import { modalValue } from "../../discord-ui";
import { InputError } from "../../errors";
import { gamePicture } from "../../pictures/game";
import { type Answer, answer } from "../../team/availability";
import { type CardGame, GAME_SQL, versus } from "../../team/card";
import type { TeamContext, TeamHandler } from "../../team/discord-controls";
import { spotLine } from "../../team/dm-messages";
import { publishedSpot } from "../../team/roster";
import { fact, names, press, row, text, view } from "../parts";
import {
  answerTo,
  clock,
  day,
  four,
  idOf,
  jersey,
  type Seat,
  seat,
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

function whoIs(context: TeamContext, gameId: string, status: Answer) {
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

function ask(context: TeamContext, game: CardGame, done?: string) {
  const to = (status: Answer) => idOf(context, `next-${status}`, game.id);
  const yes = whoIs(context, game.id, "in");
  const maybe = whoIs(context, game.id, "maybe");
  const facts = [
    game.rink && fact("venue", "Rink", escapeMarkdown(game.rink)),
    jersey(game),
    yes && fact("answer_in", "In", yes),
    maybe && fact("answer_maybe", "Maybe", maybe),
  ].filter(Boolean);
  return view({
    done,
    picture: gamePicture(context.core, game),
    body: [
      text(`### ${full(game)}. In or out?`),
      ...(facts.length ? [text(facts.join("\n"))] : []),
      row([
        press("in", to("in")),
        press("maybe", to("maybe")),
        press("out", to("out")),
      ]),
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
  const facts = [
    spot && spotLine(spot),
    game.rink && fact("venue", "Rink", escapeMarkdown(game.rink)),
    jersey(game),
  ].filter(Boolean);
  const [first, second] = (["in", "maybe", "out"] as const)
    .filter((other) => other !== status)
    .map((other) => press(other, idOf(context, `next-${other}`, game.id)));
  return view({
    done,
    picture: gamePicture(context.core, game),
    body: [
      text(
        `### ${status === "maybe" ? "You are a maybe" : `You are ${status}`}: ${full(game)}`,
      ),
      ...(facts.length ? [text(facts.join("\n"))] : []),
      row([first as never, second as never]),
    ],
    ways: four(context, "next"),
  });
}

function together(context: TeamContext, open: CardGame[], done?: string) {
  const shown = open.slice(0, 5);
  return view({
    done,
    body: [
      text(`### ${open.length} nights to answer`),
      text(
        shown.map((game) => fact("calendar", day(game), what(game))).join("\n"),
      ),
      row([
        press("open", idOf(context, "several"), {
          label: "Pick the games",
          look: "main",
        }),
        press("in", idOf(context, "all-in"), {
          label: `In for all ${shown.length}`,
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
      body: [text("### No team here yet, so no next game")],
      ways,
    });
  const asked = about
    ? mine.games.find((game) => game.id === about)
    : undefined;
  if (asked)
    return mine.answers.has(asked.id)
      ? settled(context, mine, asked, done)
      : ask(context, asked, done);
  const open = unanswered(mine);
  if (open.length >= TOGETHER) return together(context, open, done);
  if (open[0]) return ask(context, open[0], done);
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
  const sql = context.core.storage.sql;
  const saved: string[] = [];
  let refused = "";
  for (const [gameId, status] of picks) {
    try {
      answer(sql, mine.who, mine.now, {
        gameId,
        status,
        ...(context.dm ? { source: "dm" as const } : {}),
      });
      saved.push(gameId);
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      refused = error.message;
    }
  }
  return { saved, refused };
}

const gameIn = (context: TeamContext) =>
  context.target.subject.replace(/^mg:/, "");

function respond(context: TeamContext, shown: Shown = {}) {
  return answerTo(context, nextView(context, shown));
}

const answerNext =
  (status: Answer): TeamHandler =>
  (context) => {
    const mine = seat(context);
    if (!mine) return respond(context);
    const id = gameIn(context);
    const { refused } = save(context, mine, [[id, status]]);
    const game = context.core.storage.sql
      .exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, id)
      .toArray()[0];
    return respond(context, {
      done:
        refused ||
        (game
          ? `${WORD[status]} on ${weekday(game)} ${clock(game)}`
          : undefined),
    });
  };

const allIn: TeamHandler = (context) => {
  const mine = seat(context);
  if (!mine) return respond(context);
  const { saved, refused } = save(
    context,
    mine,
    unanswered(mine)
      .slice(0, 5)
      .map((game) => [game.id, "in"] as const),
  );
  return respond(context, { done: refused || `In for ${saved.length}` });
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
  several,
  "several-submit": severalSubmit,
};
