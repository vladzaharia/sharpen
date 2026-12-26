/** One game to its Captain: who may, the parts in the list below it, and the private view they share. */

import { CA_ONLY, WRITE_REFUSAL } from "../../copy";
import { cut, pick, view } from "../../discord/parts";
import { says } from "../../discord/refusals";
import { under } from "../../discord/views/private";
import { escapeMarkdown } from "../../discord-layout";
import { privateMessage, privateReply } from "../../discord-ui";
import type { Message } from "../../protocol";
import { type CardGame, GAME_SQL, people, rankRoles } from "../card";
import type { TeamContext } from "../discord";
import { refusalRows } from "../dm";
import { dutiesOn } from "../duties";
import { captainSeat, type standing } from "../game-discord";
import { gameWho, mayWrite, type Who } from "../games";
import { dayClock } from "../ticket/times";

export const PARTS = [
  "roll",
  "lines",
  "subs",
  "duties",
  "after",
  "game",
] as const;
export type GamePart = (typeof PARTS)[number];

const WORDS: Record<GamePart, string> = {
  roll: "Who's in",
  lines: "Lines",
  subs: "Subs",
  duties: "Duties",
  after: "After the game",
  game: "Game",
};

export const nowSeconds = () => Math.floor(Date.now() / 1000);
export const findCardGame = (sql: SqlStorage, gameId: string) =>
  sql.exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, gameId).toArray()[0];
export const isOpen = (game: CardGame, now: number) =>
  game.status === "scheduled" && now < game.starts_at;
export const when = (game: CardGame) =>
  dayClock(game.starts_at, game.time_zone);

/**
 * A team's names, short: `plain` for button labels, list options and form titles, which show what they are
 * given; `written` where Discord reads markdown.
 */
export function namesIn(sql: SqlStorage, teamId: string) {
  const rows = people(sql, teamId);
  const plain = (id: string | null) =>
    cut((id && rows.get(id)?.name) || "Player");
  return { plain, written: (id: string | null) => escapeMarkdown(plain(id)) };
}

export const gid = (gameId: string, action: string) => {
  const id = `tm:game:${gameId}:${action}`;
  if (id.length > 100) throw new Error(`custom id too long: ${id.length}`);
  return id;
};

export const whoOf = (context: TeamContext): Who =>
  gameWho(
    context.core.storage.sql,
    rankRoles(context.core),
    context.access,
    context.actor,
  );

const refuse = (title: string) => privateReply(title, refusalRows(false));

export type Allowed =
  | { game: CardGame; seat: NonNullable<ReturnType<typeof standing>> }
  | { error: object };

export function allowedWriter(
  context: TeamContext,
  gameId: string,
): { game: CardGame; who: Who } | { error: object } {
  const game = findCardGame(context.core.storage.sql, gameId);
  if (!game) return { error: refuse(says("game_gone", {})) };
  const who = whoOf(context);
  if (!mayWrite(who, game.team_id)) return { error: refuse(WRITE_REFUSAL) };
  return { game, who };
}

/** The game and the caller when they are a Captain or Alternate of its team; otherwise the card that says why not. */
export function allowed(context: TeamContext, gameId: string): Allowed {
  const checked = allowedWriter(context, gameId);
  if ("error" in checked) return checked;
  const { game } = checked;
  const seat = captainSeat(context, game.team_id);
  if (!seat) return { error: refuse(CA_ONLY) };
  return { game, seat };
}

/** The list under a game: its parts, the shown one kept. */
export const parts = (sql: SqlStorage, game: CardGame, on: GamePart) =>
  pick(
    gid(game.id, "part"),
    WORDS[on],
    PARTS.filter(
      (part) =>
        (part !== "lines" || game.lineup_enabled !== 0) &&
        (part !== "subs" || game.status === "scheduled") &&
        (part !== "duties" || dutiesOn(sql, game.team_id).length > 0),
    ).map((value) => ({ value, label: WORDS[value] })),
    on,
  );

/** A game's part as the private view: what the last press did, the body, the parts, Back and Next. */
export const partView = (
  context: TeamContext,
  game: CardGame,
  on: GamePart,
  given: {
    done?: string;
    /** "denied" where what was asked for did not happen. */
    mark?: "denied";
    body: Parameters<typeof view>[0]["body"];
  },
): Message =>
  view({
    done: given.done,
    mark: given.mark,
    body: [...given.body, parts(context.core.storage.sql, game, on)],
    ways: under(context, "everything"),
  });

/** A press on a shared message opens a private reply; on a private one it changes it. */
export const show = ({ core, i }: TeamContext, message: Message) =>
  message.pictures && core.respond
    ? core.respond(message)
    : privateMessage(message, i);

export const picked = (context: TeamContext) =>
  (context.i.data as { values?: string[] } | undefined)?.values?.[0] ?? "";
