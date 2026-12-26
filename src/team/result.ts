import {
  FORFEIT_MARK,
  NOBODY_NAMED,
  OUTCOME_WORDS,
  RESULT_SCORE_RANGE,
  UNOFFICIAL,
} from "../copy";
import { outcomeWord, resultWords } from "../core/results";
import { textEmoji } from "../emojis";
import { InputError } from "../errors";
import { namesOf, spellingsOf } from "../people/facts";
import { type CardGame, GAME_SQL } from "./card";
import {
  applyGamedayOp,
  type GamedayCaller,
  GamedayRefusal,
  opGame,
  touchGame,
} from "./gameday";
import { type GameRow, onChanged } from "./games";
import { leaguePrint } from "./league/hidden";
import { sheetKeyOf } from "./league/sheet-key";
import { withNightGoals } from "./night-goals";
import {
  type GoalAgainst,
  type GoalRow,
  goalsAgainst,
  teamGoals,
} from "./scoring";

type Sql = Pick<SqlStorage, "exec">;
type ResultGame = CardGame & {
  goals_for: number | null;
  goals_against: number | null;
  decided_in: string | null;
  result: string | null;
  result_source: string | null;
  game_ref: string | null;
  updated_at: number;
};

const isFinal = (game: Pick<CardGame, "status">) =>
  game.status === "final" || game.status === "forfeit";

export const resultGame = (sql: Sql, gameId: string) =>
  sql.exec<ResultGame>(`${GAME_SQL} WHERE games.id = ?`, gameId).toArray()[0];

/** One goal line's people, as league player refs. */
type Goal = {
  ours: boolean;
  period: string;
  clock: string;
  scorer: string | null;
  assists: string[];
  /** A goal of the night's list with no scorer: what to call it. */
  nobody?: string;
};
type Player = {
  personId: string | null;
  name: string;
  number: string;
  goalie: boolean;
  goals: number | null;
  assists: number | null;
  pim: number | null;
  saves: number | null;
  goalsAgainst: number | null;
  ours: boolean;
};
export type Sheet = { goals: Goal[]; players: Map<string, Player> };

/** The game's sheet as it is read: the stored one, with the night's goals while the league has none. */
export const sheetOf = (sql: Sql, game: ResultGame): Sheet | null =>
  withNightGoals(sql, game.id, storedSheet(sql, game), NOBODY_NAMED);

/** The game's stored sheet (league or upload), or null while none is in. */
export function storedSheet(sql: Sql, game: ResultGame): Sheet | null {
  const [provider, leagueRef, gameRef] = sheetKeyOf(game);
  const ours = game.provider
    ? sql
        .exec<{ ref: string }>(
          "SELECT league_team_ref AS ref FROM team_league_links WHERE team_id = ? AND provider = ? AND league_ref = ? AND conflict IS NULL ORDER BY season_ref = ? DESC, confirmed_at DESC LIMIT 1",
          game.team_id,
          game.provider,
          game.league_ref,
          game.season_ref ?? "",
        )
        .toArray()[0]?.ref
    : game.team_id;
  const players = new Map<string, Player>();
  const print = leaguePrint(sql);
  for (const row of sql
    .exec<{
      player_ref: string;
      linked_id: string | null;
      league_team_ref: string;
      sheet_name: string;
      sheet_number: string;
      goalie: number;
      goals: number | null;
      assists: number | null;
      pim: number | null;
      saves: number | null;
      goals_against: number | null;
    }>(
      `SELECT s.*, COALESCE(l.person_id, s.person_id) AS linked_id
       FROM game_player_stats s
       LEFT JOIN player_league_links l ON l.provider = s.provider AND l.league_ref = s.league_ref
         AND l.player_ref = s.player_ref AND l.conflict IS NULL
       WHERE s.provider = ? AND s.league_ref = ? AND s.game_ref = ? ORDER BY s.player_ref`,
      provider,
      leagueRef,
      gameRef,
    )
    .toArray())
    players.set(row.player_ref, {
      personId: row.linked_id,
      ...print(
        provider,
        leagueRef,
        row.player_ref,
        row.sheet_name,
        row.sheet_number,
      ),
      goalie: row.goalie === 1,
      goals: row.goals,
      assists: row.assists,
      pim: row.pim,
      saves: row.saves,
      goalsAgainst: row.goals_against,
      ours: row.league_team_ref === ours,
    });
  const known = spellingsOf(
    sql,
    [...players.values()].flatMap((player) => player.personId ?? []),
  );
  for (const player of players.values())
    player.name = known.get(player.personId ?? "")?.[0] ?? player.name;
  const goals = sql
    .exec<{
      league_team_ref: string;
      period: string;
      clock: string;
      scorer_ref: string | null;
      assist1_ref: string | null;
      assist2_ref: string | null;
    }>(
      "SELECT league_team_ref, period, clock, scorer_ref, assist1_ref, assist2_ref FROM game_goals WHERE provider = ? AND league_ref = ? AND game_ref = ? ORDER BY seq",
      provider,
      leagueRef,
      gameRef,
    )
    .toArray()
    .map((row) => ({
      ours: row.league_team_ref === ours,
      period: row.period,
      clock: row.clock,
      scorer: row.scorer_ref,
      assists: [row.assist1_ref, row.assist2_ref].filter(
        (ref): ref is string => ref !== null,
      ),
    }));
  return players.size || goals.length ? { goals, players } : null;
}

const PERIOD_WORD: Record<string, string> = {
  "1": "1st period",
  "2": "2nd period",
  "3": "3rd period",
  OT: "Overtime",
};

type Scored = Pick<
  ResultGame,
  | "goals_for"
  | "goals_against"
  | "decided_in"
  | "status"
  | "result"
  | "result_source"
>;

/** Whether a score is a Captain's or Alternate's, not yet the league's: the one rule for Discord and the web. */
export const isUnofficial = (game: Pick<ResultGame, "result_source">) =>
  game.result_source === "ca";

/** The score in words, "Won 4–2 OT", or null while there is none: shared by Discord and the web. */
export function scoreWords(
  game: Scored,
  bold = false,
): { text: string; outcome: string; unofficial: boolean } | null {
  const { goals_for: gf, goals_against: ga } = game;
  if (gf === null || ga === null) return null;
  const word = outcomeWord(gf, ga, game.result);
  const words = resultWords(gf, ga, {
    status: game.status,
    result: game.result,
    decidedIn: game.decided_in,
  });
  const forfeit = game.status === "forfeit";
  return {
    text: bold ? words.replace(/\d+–\d+/, "**$&**") : words,
    // What the digits do not say: Won, Lost or Tied, and a forfeit.
    outcome: forfeit ? `${word}, ${FORFEIT_MARK}` : word,
    unofficial: isUnofficial(game),
  };
}

/** The emoji of how a game with a score ended. */
export function outcomeEmoji(game: ResultGame) {
  const forfeit = game.status === "forfeit";
  const word = outcomeWord(
    game.goals_for as number,
    game.goals_against as number,
    game.result,
  );
  const win = word === OUTCOME_WORDS.won;
  const tie = word === OUTCOME_WORDS.tied;
  return forfeit
    ? "game_forfeit"
    : tie
      ? "result_tie"
      : game.decided_in && game.decided_in !== "REG"
        ? win
          ? "result_otw"
          : "result_otl"
        : win
          ? "result_win"
          : "result_loss";
}

/** The outcome's emoji, then the score in words (8.5). */
export function scoreLine(game: ResultGame): string {
  const { goals_for: gf, goals_against: ga } = game;
  const words = scoreWords(game, true);
  if (gf === null || ga === null || !words)
    return `${textEmoji("game_final")} Final`;
  const emoji = outcomeEmoji(game);
  return `${textEmoji(emoji)} ${words.text}${words.unofficial ? ` · ${UNOFFICIAL}` : ""}`;
}

/** The score line of a finished game, or null while it has no result (the After tab). */
export function resultLineOf(sql: Sql, gameId: string): string | null {
  const game = resultGame(sql, gameId);
  return game && isFinal(game) ? scoreLine(game) : null;
}

export const mvpOf = (sql: Sql, gameId: string) =>
  sql
    .exec<{ person_id: string | null }>(
      "SELECT person_id FROM game_awards WHERE game_id = ? AND award = 'mvp'",
      gameId,
    )
    .toArray()[0]?.person_id ?? null;

/** The MVP, by id and name, for each of these games that has one. */
export function mvpNames(sql: Sql, gameIds: readonly string[]) {
  if (gameIds.length === 0)
    return new Map<string, { personId: string; name: string }>();
  // One statement names everyone who typed a name or has a Discord one.
  const awards = sql
    .exec<{ game_id: string; person_id: string; name: string | null }>(
      `SELECT a.game_id, a.person_id, COALESCE(NULLIF(trim(p.name), ''),
         (SELECT NULLIF(trim(m.name), '') FROM profiles pr JOIN members m ON m.id = pr.discord_id
          WHERE pr.person_id = p.id AND trim(m.name) != '' LIMIT 1)) AS name
       FROM game_awards a JOIN people p ON p.id = a.person_id
       WHERE a.award = 'mvp' AND a.game_id IN (SELECT value FROM json_each(?)) ORDER BY a.rowid DESC`,
      JSON.stringify(gameIds),
    )
    .toArray();
  const unnamed = awards.flatMap((row) => (row.name ? [] : [row.person_id]));
  const called = unnamed.length ? namesOf(sql, unnamed) : undefined;
  return new Map(
    awards.flatMap((row) => {
      const name = row.name ?? called?.get(row.person_id);
      return name
        ? [[row.game_id, { personId: row.person_id, name }] as const]
        : [];
    }),
  );
}

/** What the Game page's Result panel lists beside the score: the MVP and our goals, in plain words (no mentions). */
export function resultSummary(sql: Sql, gameId: string, viewer?: string) {
  const game = resultGame(sql, gameId);
  if (!game)
    return {
      mvp: null,
      goals: [] as string[],
      goalRows: [] as GoalRow[],
      against: [] as GoalAgainst[],
      score: null as ReturnType<typeof scoreWords>,
    };
  const mvp = mvpOf(sql, gameId);
  const sheet = isFinal(game) ? sheetOf(sql, game) : null;
  const goalRows = teamGoals(sheet, viewer);
  return {
    score: scoreWords(game),
    mvp: mvp ? (namesOf(sql, [mvp]).get(mvp) ?? null) : null,
    goalRows,
    against: goalsAgainst(sheet),
    goals: goalRows.map((goal) => {
      const period = goal.overtime ? "OT" : (goal.period ?? "");
      return [
        PERIOD_WORD[period],
        goal.time,
        goal.scorer,
        goal.assists.length ? `(${goal.assists.join(", ")})` : "",
      ]
        .filter(Boolean)
        .join(" ");
    }),
  };
}

export type ResultInput = {
  gameId: string;
  goalsFor: unknown;
  goalsAgainst: unknown;
  decidedIn?: unknown;
};

const SCORE = /^\d{1,2}$/;

/**
 * Enter Result: a Captain or Alternate of the game's team, or a manager acting for it on the dashboard, saves the score as Unofficial.
 * The league's own result is never replaced by hand; the same score again writes nothing.
 */
export function enterResult(
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  input: ResultInput,
) {
  const game = (() => {
    try {
      return opGame(sql, caller, now, input.gameId);
    } catch (error) {
      if (error instanceof GamedayRefusal) throw new InputError(error.message);
      throw error;
    }
  })();
  if (game.starts_at > now) throw new InputError("The game hasn't started.");
  const [goalsFor, goalsAgainst] = [input.goalsFor, input.goalsAgainst].map(
    (value) => (SCORE.test(String(value).trim()) ? Number(value) : NaN),
  ) as [number, number];
  if (Number.isNaN(goalsFor))
    throw new InputError(RESULT_SCORE_RANGE, "goalsFor");
  if (Number.isNaN(goalsAgainst))
    throw new InputError(RESULT_SCORE_RANGE, "goalsAgainst");
  const decided =
    goalsFor === goalsAgainst
      ? "REG"
      : String(input.decidedIn ?? "REG").toUpperCase();
  if (!["REG", "OT", "SO"].includes(decided))
    throw new InputError("Pick how it ended.", "decidedIn");
  const before = sql
    .exec<{
      status: string;
      result_source: string | null;
      goals_for: number | null;
      goals_against: number | null;
      decided_in: string | null;
    }>(
      "SELECT status, result_source, goals_for, goals_against, decided_in FROM games WHERE id = ?",
      game.id,
    )
    .one();
  if (before.result_source === "league")
    throw new InputError("The league's result is in.");
  if (
    before.status === "final" &&
    before.goals_for === goalsFor &&
    before.goals_against === goalsAgainst &&
    before.decided_in === decided
  )
    return { changed: false };
  const result =
    goalsFor > goalsAgainst
      ? "W"
      : goalsFor === goalsAgainst
        ? "T"
        : decided === "OT"
          ? "OTL"
          : decided === "SO"
            ? "SOL"
            : "L";
  const old = sql
    .exec<GameRow>("SELECT * FROM games WHERE id = ?", game.id)
    .one();
  sql.exec(
    "UPDATE games SET status = 'final', goals_for = ?, goals_against = ?, decided_in = ?, result = ?, result_source = 'ca', result_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?",
    goalsFor,
    goalsAgainst,
    decided,
    result,
    caller.discordId,
    now,
    game.id,
  );
  sql.exec(
    "INSERT INTO game_changes (game_id, at, source, field, before, after, actor_id) VALUES (?, ?, 'person', 'result', ?, ?, ?)",
    game.id,
    now,
    before.goals_for === null
      ? null
      : `${before.goals_for}-${before.goals_against}`,
    `${goalsFor}-${goalsAgainst}`,
    caller.discordId,
  );
  // A league result held against the old score now compares with the one just entered.
  const held = sql.exec(
    "UPDATE league_review SET detail = json_set(detail, '$.yours', json(?)), updated_at = ? WHERE kind = 'result' AND subject = ? AND decision IS NULL",
    JSON.stringify({
      for: goalsFor,
      against: goalsAgainst,
      decidedIn: decided,
      result,
    }),
    now,
    `game:${game.id}`,
  ).rowsWritten;
  if (held) touchGame(sql, game.id);
  onChanged(sql, game.id, old, now);
  return { changed: true };
}

/** Whether this caller may enter the score now: a Captain, an Alternate or a manager acting for the team, the game started and open, no league result. */
export function mayEnterResult(
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  gameId: string,
): boolean {
  try {
    const game = opGame(sql, caller, now, gameId);
    if (game.starts_at > now) return false;
  } catch (error) {
    if (error instanceof GamedayRefusal) return false;
    throw error;
  }
  return (
    sql
      .exec<{ result_source: string | null }>(
        "SELECT result_source FROM games WHERE id = ?",
        gameId,
      )
      .toArray()[0]?.result_source !== "league"
  );
}

/** The MVP is the gameday op itself, so Discord and the app share one state, one check and one compare-and-set. */
export const setMvp = (
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  gameId: string,
  personId: string | null,
  expectedVersion: number | null,
) =>
  applyGamedayOp(sql, caller, now, {
    action: "mvp-set",
    gameId,
    personId,
    expectedVersion,
  });
