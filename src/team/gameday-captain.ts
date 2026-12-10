import { KEEP_OURS, USE_LEAGUE } from "../copy";
import {
  appealOf,
  applyDisciplineAction,
  disciplineView,
  type SuspensionRow,
  suspensionShownTo,
} from "./discipline";
import {
  type GamedayCaller,
  GamedayRefusal,
  gamedayAccess,
  gamedayTeam,
  type OpResult,
  resolveGame,
  revisionOf,
  unseenGame,
} from "./gameday";
import { postView } from "./gameday-captain-view";
import {
  captainWho,
  type GameCaller,
  ownGame,
  refusing,
} from "./gameday-games";
import { retryGamePost } from "./games";
import { decideReview } from "./league/sync";
import { seedRules } from "./rules/store";

/**
 * The Captain and Alternate actions that have no dashboard path: retry a failed post, decide a league change, and the
 * suspension work a Captain may do (mark a game served, record an appeal; adding, editing, lifting and restoring are
 * manager work on the dashboard). Each calls the domain function the dashboard calls, as a Captain of the game's team:
 * a manager or administrator acting for the team gets what a Captain gets there and no more (`captainWho`).
 */
export const CAPTAIN_ACTIONS = [
  "post-retry",
  "league-decide",
  "susp-game-mark",
  "susp-appeal",
] as const;
export type CaptainAction = (typeof CAPTAIN_ACTIONS)[number];
export const isCaptainAction = (action: unknown): action is CaptainAction =>
  CAPTAIN_ACTIONS.includes(action as CaptainAction);

type Sql = GameCaller["core"]["storage"]["sql"];

/** The game's revision moves, so a device polling it reads the change. */
const touch = (sql: Sql, gameId: string) =>
  sql.exec(
    "UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = ?",
    gameId,
  );

function retry(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const game = ownGame(caller, payload.gameId);
  const key =
    typeof payload.key === "string"
      ? payload.key
      : (postView(sql, game, now).key ?? "");
  refusing(() =>
    retryGamePost(
      sql,
      captainWho(sql, caller, game.team_id),
      now,
      game.id,
      key,
    ),
  );
  touch(sql, game.id);
  return {
    saved: true,
    changed: true,
    current: { gameId: game.id, key },
    revision: revisionOf(sql, game.id),
  };
}

function decide(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const game = ownGame(caller, payload.gameId);
  const decision = payload.decision;
  if (decision !== "apply" && decision !== "keep")
    throw new GamedayRefusal(
      `Choose ${USE_LEAGUE} or ${KEEP_OURS}.`,
      "bad-input",
      "decision",
    );
  const held = sql
    .exec<{ id: string }>(
      "SELECT id FROM league_review WHERE id = ? AND game_id = ?",
      String(payload.id ?? ""),
      game.id,
    )
    .toArray()[0];
  if (!held) throw new GamedayRefusal("Change not found.", "bad-input");
  const row = refusing(() =>
    decideReview(
      sql,
      captainWho(sql, caller, game.team_id),
      now,
      held.id,
      decision,
      typeof payload.target === "string" ? payload.target : undefined,
      caller.core,
    ),
  );
  // A merge keeps the manual game and drops this one: the answer names the game that stands.
  const stands = resolveGame(sql, game.id) ?? game;
  touch(sql, stands.id);
  return {
    saved: true,
    changed: true,
    current: { reviewId: row.id, decision, gameId: stands.id },
    revision: revisionOf(sql, stands.id),
  };
}

const personOf = (sql: Sql, discordId: string) =>
  sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM profiles WHERE discord_id = ?",
      discordId,
    )
    .toArray()[0]?.person_id;

/** The `susp-*` call as the team's Captain: the dashboard's function, its rules and refusals. */
function suspension(
  caller: GameCaller,
  now: number,
  teamId: string,
  payload: Record<string, unknown>,
) {
  const sql = caller.core.storage.sql;
  seedRules(caller.core.storage);
  return refusing(() =>
    applyDisciplineAction(
      {
        sql,
        who: captainWho(sql, caller, teamId),
        personId: personOf(sql, caller.discordId),
        now,
        zone: caller.zone,
      },
      payload,
    ),
  );
}

function mark(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const game = ownGame(caller, payload.gameId);
  const row = () =>
    sql
      .exec<{ state: string; version: number }>(
        "SELECT state, version FROM suspension_games WHERE person_id = ? AND game_id = ?",
        String(payload.personId ?? ""),
        game.id,
      )
      .toArray()[0];
  const before = row()?.version ?? 0;
  suspension(caller, now, game.team_id, payload);
  const after = row();
  touch(sql, game.id);
  return {
    saved: true,
    changed: (after?.version ?? 0) !== before,
    current: {
      gameId: game.id,
      personId: payload.personId,
      state: after?.state ?? null,
      version: after?.version ?? 0,
    },
    revision: revisionOf(sql, game.id),
  };
}

/** An appeal is for a suspension, not a game: its result's `revision` is 0. */
function appeal(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const teamId = gamedayTeam(sql, caller, payload.teamId);
  const found = sql
    .exec<SuspensionRow>(
      "SELECT * FROM suspensions WHERE id = ?",
      String(payload.id ?? ""),
    )
    .toArray()[0];
  // A suspension the team's Captains may not see answers as a game of another team does.
  if (!found || !suspensionShownTo(sql, found, teamId)) throw unseenGame();
  suspension(caller, now, teamId, payload);
  const after = sql
    .exec<{ version: number; appeal_sent_on: string | null }>(
      "SELECT version, appeal_sent_on FROM suspensions WHERE id = ?",
      found.id,
    )
    .one();
  return {
    saved: true,
    changed: after.version !== found.version,
    current: {
      id: found.id,
      version: after.version,
      appealSentOn: after.appeal_sent_on,
    },
    revision: 0,
  };
}

/** Applies one Captain action inside the caller's `runMutation` transaction; rank is read here, when the op is applied. */
export function applyCaptainOp(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  switch (payload.action) {
    case "post-retry":
      return retry(caller, now, payload);
    case "league-decide":
      return decide(caller, now, payload);
    case "susp-game-mark":
      return mark(caller, now, payload);
    case "susp-appeal":
      return appeal(caller, now, payload);
    default:
      throw new GamedayRefusal("Unknown action.", "unknown-action");
  }
}

const LEADS = ["captain", "alternate"];
const MATCHES = 30;
const CALLED_OFF = ["cancelled", "postponed"];

/**
 * `GET /api/gameday/discipline`: a team's open suspensions, the games that can count toward each and what the caller
 * may do. Null for a team the caller may not open (the reader refuses first).
 */
export function gamedayDiscipline(
  sql: Sql,
  caller: GamedayCaller,
  teamId: unknown,
  now: number,
) {
  if (!gamedayAccess(sql, caller, teamId)) throw unseenGame();
  const id = teamId as string;
  const who = captainWho(sql, caller, id);
  const view = disciplineView(sql, who, id);
  if (!view) throw unseenGame();
  return {
    teamId: id,
    // Adding, editing, lifting and restoring a suspension are manager work on the dashboard.
    may: { markServed: true, appeal: true },
    open: view.suspensions
      .filter((row) => row.state === "active")
      .map((row) => {
        const leads =
          row.teamId !== null && LEADS.includes(who.rank(row.teamId) ?? "");
        const marks = new Map(
          sql
            .exec<{ game_id: string; state: string; version: number }>(
              "SELECT game_id, state, version FROM suspension_games WHERE person_id = ?",
              row.personId,
            )
            .toArray()
            .map((item) => [item.game_id, item]),
        );
        const matches =
          leads && row.teamId
            ? sql
                .exec<{ id: string; local_date: string; opponent: string }>(
                  `SELECT id, local_date, opponent FROM games
                   WHERE team_id = ? AND kind IN ('game','playoff') AND archived_at IS NULL
                     AND status NOT IN (${CALLED_OFF.map(() => "?").join(",")})
                     AND local_date > ? AND starts_at <= ?
                   ORDER BY starts_at DESC, id LIMIT ?`,
                  row.teamId,
                  ...CALLED_OFF,
                  row.onDate,
                  now,
                  MATCHES,
                )
                .toArray()
                .reverse()
                .map((game) => ({
                  gameId: game.id,
                  date: game.local_date,
                  opponent: game.opponent,
                  state: marks.get(game.id)?.state ?? null,
                  version: marks.get(game.id)?.version ?? 0,
                }))
            : [];
        const served = row.served.filter(
          (item) => item.state === "served",
        ).length;
        const stored = sql
          .exec<SuspensionRow>("SELECT * FROM suspensions WHERE id = ?", row.id)
          .one();
        return {
          id: row.id,
          personId: row.personId,
          name: row.name,
          onDate: row.onDate,
          games: row.games,
          openEnded: row.openEnded,
          served,
          remaining: row.openEnded
            ? null
            : Math.max(0, (row.games ?? 0) - served),
          appealSentOn: row.appealSentOn,
          appealDeadline: row.appealDeadline,
          version: row.version,
          canAppeal: leads && appealOf(sql, stored).appealable,
          canMark: leads && matches.length > 0,
          matches,
        };
      }),
  };
}
