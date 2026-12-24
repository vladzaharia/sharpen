/**
 * What a final asks of the Captain and Alternates, by direct message: the score that has not come in,
 * the MVP, and which score stands where the league has another one.
 */

import { enqueueNotice } from "../../core/delivery";
import { runMutation } from "../../core/ledger";
import type { Core } from "../../core/module";
import { alert, name, only, press, sentence } from "../../discord/parts";
import type { NoticeRing } from "../../discord/rings";
import { forServer } from "../../discord-layout";
import { modalValue } from "../../discord-ui";
import { InputError } from "../../errors";
import { nameOf } from "../../people/facts";
import { currentCa } from "../alerts";
import type { CardGame } from "../card";
import { GAME_SQL } from "../card";
import type { TeamHandler } from "../discord";
import { standing } from "../game-discord";
import { applyGamedayOp, GamedayRefusal, mvpCandidates } from "../gameday";
import { decideReview } from "../league/sync";
import { scoreModal } from "../manage-discord";
import { enterResult } from "../result";
import { wayDown } from "./know";

/** The score is asked for this long after the game ends (seconds), and nothing is asked two days after it. */
const ASK_AFTER = 3600;
const OVER = 48 * 3600;

type Ask = {
  id: string;
  /** Epoch seconds. */
  at: number;
  ring: NoticeRing;
  game: CardGame;
  message: (guildId: string) => ReturnType<typeof alert>;
};

const gameOf = (core: Core, id: string) =>
  core.storage.sql
    .exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, id)
    .toArray()[0];

const versusName = (game: CardGame) => name(game.opponent ?? "");

const askScore = (game: CardGame, guildId: string) =>
  alert({
    say: `${name(game.team_name)}: how did it end against ${versusName(game)}?`,
    buttons: [[press("score", `tm:dm:${guildId}:${game.id}:score`)]],
  });

const askMvp = (core: Core, game: CardGame, guildId: string, score: string) => {
  const { sql } = core.storage;
  return alert({
    say: `${name(game.team_name)}: ${score}. Who was the MVP?`,
    select: {
      type: 1,
      components: [
        {
          type: 3,
          custom_id: `tm:dm:${guildId}:${game.id}:mvp-pick`,
          placeholder: "Pick a player",
          min_values: 1,
          max_values: 1,
          options: mvpCandidates(sql, game.id)
            .slice(0, 25)
            .map((id) => ({
              label: nameOf(core.storage.sql, id).slice(0, 100),
              value: id,
              default: id === mvpRow(core, game.id)?.person_id,
            })),
        },
      ],
    },
    buttons: [
      [
        press("score", `tm:dm:${guildId}:${game.id}:score`, {
          label: "Change the score",
          look: "plain",
        }),
      ],
    ],
  });
};

const mvpRow = (core: Core, gameId: string) =>
  core.storage.sql
    .exec<{ person_id: string | null; version: number }>(
      "SELECT person_id, version FROM game_awards WHERE game_id = ? AND award = 'mvp'",
      gameId,
    )
    .toArray()[0];

const scoreOfGame = (ours: number, theirs: number) =>
  `${ours === theirs ? "tied" : ours > theirs ? "won" : "lost"} ${ours}–${theirs}`;

/** Every question a final still has, sent or not. */
function asks(core: Core, now: number): Ask[] {
  const { sql } = core.storage;
  const out: Ask[] = [];
  for (const { id } of sql
    .exec<{ id: string }>(
      "SELECT id FROM games WHERE opponent <> '' AND status IN ('scheduled', 'final') AND archived_at IS NULL AND ends_at > ?",
      now - OVER,
    )
    .toArray()) {
    const game = gameOf(core, id);
    if (!game) continue;
    const { goals_for: ours, goals_against: theirs } = sql
      .exec<{ goals_for: number | null; goals_against: number | null }>(
        "SELECT goals_for, goals_against FROM games WHERE id = ?",
        id,
      )
      .one();
    if (ours === null || theirs === null)
      out.push({
        id: `final:score:${id}`,
        at: game.ends_at + ASK_AFTER,
        ring: "captain.score",
        game,
        message: (guildId) => askScore(game, guildId),
      });
    else if (!mvpRow(core, id) && mvpCandidates(sql, id).length)
      out.push({
        id: `final:mvp:${id}`,
        at: now,
        ring: "captain.score",
        game,
        message: (guildId) =>
          askMvp(core, game, guildId, scoreOfGame(ours, theirs)),
      });
  }
  for (const row of sql
    .exec<{ id: string; game_id: string; detail: string }>(
      "SELECT id, game_id, detail FROM league_review WHERE kind = 'result' AND decision IS NULL AND json_extract(detail, '$.superseded') IS NULL",
    )
    .toArray()) {
    const game = gameOf(core, row.game_id);
    if (!game || game.ends_at <= now - OVER) continue;
    const { league, yours } = JSON.parse(row.detail) as {
      league?: { for: number; against: number };
      yours?: { for: number; against: number };
    };
    if (!league || !yours) continue;
    const theirs = `${league.for}–${league.against}`;
    const ours = `${yours.for}–${yours.against}`;
    out.push({
      id: `final:review:${row.id}:${theirs}:${ours}`,
      at: now,
      ring: "captain.question",
      game,
      message: (guildId) =>
        alert({
          say: `${name(game.team_name)}: the league has ${theirs}, we have ${ours}. Which one?`,
          buttons: [
            [
              press("use", `tm:dm:${guildId}:${row.id}:result-use`, {
                label: `Use ${theirs}`,
              }),
              press("keep", `tm:dm:${guildId}:${row.id}:result-keep`, {
                label: `Keep ${ours}`,
              }),
            ],
          ],
        }),
    });
  }
  return out;
}

const told = (ask: Ask) => `told:${ask.id}`;

/** Queues each question once, to whoever captains the team when it is due. */
export function askCaptains(core: Core, now: number) {
  const guildId = core.storage.kv.get<string>("guild-id");
  if (!guildId) return;
  for (const ask of asks(core, now)) {
    if (ask.at > now || core.storage.kv.get(told(ask))) continue;
    const cas = currentCa(core, ask.game.team_id);
    if (!cas.length) continue;
    const message = forServer(core.storage, () => ask.message(guildId));
    for (const ca of cas)
      enqueueNotice(core.storage, {
        id: `${ask.id}:${ca.discordId}`,
        userId: ca.discordId,
        message,
        ring: ask.ring,
        startsAt: ask.game.starts_at,
        module: "team",
      });
    core.storage.kv.put(told(ask), 1);
  }
}

export const askWakes = (core: Core, now: number) =>
  asks(core, now)
    .filter(
      (ask) =>
        !core.storage.kv.get(told(ask)) &&
        currentCa(core, ask.game.team_id).length,
    )
    .map((ask) => Math.max(ask.at, now) * 1000);

const said = (context: Parameters<TeamHandler>[0], say: string) => ({
  type: 7,
  data: only(
    sentence({ say, buttons: wayDown(context.core, context.target.subject) }),
  ),
});

/** One write by whoever pressed, once per interaction. Their rank is read by the write, in the same step. */
const write =
  (
    change: (
      context: Parameters<TeamHandler>[0],
      seat: NonNullable<ReturnType<typeof standing>>,
      now: number,
    ) => string,
  ): TeamHandler =>
  (context) =>
    runMutation(
      context.core.storage,
      "mutations",
      `tm-int:${context.i.id}`,
      () => {
        const seat = standing(context, context.actor);
        try {
          if (!seat) throw new InputError("Only a Captain or Alternate can.");
          return said(
            context,
            change(context, seat, Math.floor(Date.now() / 1000)),
          );
        } catch (error) {
          if (!(error instanceof InputError || error instanceof GamedayRefusal))
            throw error;
          return {
            type: 4,
            data: {
              ...only(
                sentence({
                  say: error.message,
                  buttons: wayDown(context.core, context.target.subject),
                }),
              ),
              flags: 32768 | 64,
            },
          };
        }
      },
    );

const gamedayCaller = (
  context: Parameters<TeamHandler>[0],
  seat: NonNullable<ReturnType<typeof standing>>,
) => ({ discordId: context.actor.id, rank: seat.who.rank });

const openScore: TeamHandler = (context) => {
  const game = gameOf(context.core, context.target.subject);
  if (!game) return said(context, "That game is gone.");
  const guildId = context.i.data?.custom_id?.split(":")[2];
  return scoreModal(`tm:dm:${guildId}:${game.id}:score-submit`, game);
};

const submitScore = write((context, seat, now) => {
  const { i } = context;
  const field = (id: string) => modalValue(i, id);
  enterResult(context.core.storage.sql, gamedayCaller(context, seat), now, {
    gameId: context.target.subject,
    goalsFor: field("goalsFor")?.value ?? "",
    goalsAgainst: field("goalsAgainst")?.value ?? "",
    decidedIn: field("decidedIn")?.values?.[0] || "REG",
  });
  return `${field("goalsFor")?.value}–${field("goalsAgainst")?.value} is in`;
});

const pickMvp = write((context, seat, now) => {
  const gameId = context.target.subject;
  const personId = (context.i.data as { values?: string[] }).values?.[0];
  if (!personId) throw new InputError("Pick a player.");
  // The first pick counts and can be changed, so the version is the one standing now.
  applyGamedayOp(context.core.storage.sql, gamedayCaller(context, seat), now, {
    action: "mvp-set",
    gameId,
    personId,
    expectedVersion: mvpRow(context.core, gameId)?.version ?? null,
  });
  return `${nameOf(context.core.storage.sql, personId)} is MVP`;
});

const decide = (decision: "apply" | "keep") =>
  write((context, seat, now) => {
    decideReview(
      context.core.storage.sql,
      {
        actorId: context.actor.id,
        access: context.access,
        rank: seat.who.rank,
      },
      now,
      context.target.subject,
      decision,
      undefined,
      context.core,
    );
    return decision === "apply"
      ? "The league’s score is in"
      : "Our score stays";
  });

export const DM_FINAL_HANDLERS: Partial<Record<string, TeamHandler>> = {
  score: openScore,
  "score-submit": submitScore,
  "mvp-pick": pickMvp,
  "result-use": decide("apply"),
  "result-keep": decide("keep"),
};
