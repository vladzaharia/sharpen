import { sheetDiffersTitle } from "../../copy";
import type { Core } from "../../core/module";
import { moduleOn, modulesOf } from "../../core/module-registry";
import { escapeMarkdown } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import { InputError } from "../../errors";
import { nameOf, sameNumber } from "../../people/facts";
import { sha256Hex } from "../../sha256";
import { raiseAlert, resolveAlert } from "../alerts";
import { recountGame } from "../discipline";
import { teamBroken } from "../discord-controls";
import { gamePeople, writeMark } from "../gameday";
import { applyPenalties } from "../penalties";
import { indexOf, livePool, match } from "../positions-import";
import { gameSeasonStarted } from "../posts";
import { isOnTeam } from "../ranks";
import { markDirty, markGameDirty } from "../smartmatch/store";
import { seasonRemoved, teamZone } from "./active";
import { onGameMerged } from "./game-merged";
import { teamMembership } from "./matching";
import type { FeedResponse, LeagueSheetRecord, Side } from "./provider";
import { LOCAL, OPPONENT, sheetKeySql } from "./sheet-key";
import { leagueSource, reviveSheet, stageKey } from "./source";
import {
  type ApplyResult,
  closeRow,
  type JobPayload,
  openRow,
  type Run,
  review,
} from "./sync";
import { normalizeName } from "./util";

/** The game sheet (design 5.7, 5.8): league pages staged per game, applied as one sheet to each linked team's game. */

type Sql = Pick<SqlStorage, "exec">;
type SheetGame = {
  id: string;
  team_id: string;
  provider: string;
  league_ref: string;
  season_ref: string | null;
  game_ref: string;
  home: number | null;
  opponent_ref: string | null;
  roll_call_confirmed_at: number | null;
};
type Mark = {
  person_id: string;
  status: "here" | "late" | "no_show" | "excused" | null;
  source: "roll-call" | "confirm" | "game-sheet";
  sheet_played: number | null;
  disagreement: "sheet-played" | "sheet-absent" | null;
};

const hashOf = (text: string) => sha256Hex(new TextEncoder().encode(text));
const emptyResult = (): ApplyResult => ({
  applied: true,
  inserted: [],
  changed: [],
  adopted: [],
  held: [],
  warnings: [],
});

/** A league game, or one of the team's manual games under its local keys (`LOCAL`, the team, the game). */
function gameOf(sql: Sql, id: string | undefined): SheetGame | undefined {
  const key = sheetKeySql("games");
  return id
    ? sql
        .exec<SheetGame>(
          `SELECT id, team_id, ${key.provider} AS provider, ${key.league} AS league_ref, season_ref,
             ${key.game} AS game_ref, home, opponent_ref, roll_call_confirmed_at
           FROM games WHERE id = ? AND ((game_ref IS NOT NULL AND provider IS NOT NULL) OR (provider IS NULL AND source = 'manual'))`,
          id,
        )
        .toArray()[0]
    : undefined;
}

/** The team's side in a game: the stored one, or for a game whose home is unknown the side the sheet gives the team's ref. Home when neither says. */
function sideOf(
  game: SheetGame,
  teams: LeagueSheetRecord["teams"],
  ours: string,
): Side {
  if (game.home !== null) return game.home ? "home" : "away";
  // A hand-made game has no league sheet to read a side from: it keeps its team on the away side, as it always has.
  if (game.provider === LOCAL) return "away";
  return teams.find((t) => ours && t.leagueTeamRef === ours)?.side ?? "home";
}

/** The game's two league team refs: ours from the link, theirs from the game or the sheet's teams. */
function refsOf(sql: Sql, game: SheetGame, teams: LeagueSheetRecord["teams"]) {
  const local = game.provider === LOCAL;
  const ours = local
    ? game.team_id
    : (sql
        .exec<{ ref: string }>(
          "SELECT league_team_ref AS ref FROM team_league_links WHERE team_id = ? AND provider = ? AND league_ref = ? AND conflict IS NULL ORDER BY season_ref = ? DESC, confirmed_at DESC LIMIT 1",
          game.team_id,
          game.provider,
          game.league_ref,
          game.season_ref ?? "",
        )
        .toArray()[0]?.ref ?? "");
  const side = sideOf(game, teams, ours);
  const theirs = local
    ? OPPONENT
    : (game.opponent_ref ??
      teams.find((t) => t.side !== side)?.leagueTeamRef ??
      "");
  return {
    side,
    ours,
    theirs,
    ref: (s: Side) => (s === side ? ours : theirs),
    sides:
      side === "home"
        ? { home: ours, away: theirs }
        : { home: theirs, away: ours },
  };
}

/**
 * A sheet's lines as the league and an upload are compared on: players and goals, with names normalised the way
 * player matching does so case and spacing never make a difference.
 */
function linesOf(sheet: LeagueSheetRecord, side: Side) {
  const name = normalizeName;
  const lines = new Map<string, string>();
  for (const p of sheet.players.filter((p) => p.side === side))
    lines.set(
      normalizeName(p.name),
      `${name(p.name)} ${p.goals} G ${p.assists} A ${p.pim} PIM`,
    );
  for (const g of sheet.goalies.filter((g) => g.side === side))
    if (!lines.has(normalizeName(g.name)))
      lines.set(
        normalizeName(g.name),
        g.goalsAgainst === null
          ? name(g.name)
          : `${name(g.name)} ${g.goalsAgainst} GA`,
      );
  const names = new Map<string, string>();
  for (const p of [...sheet.players, ...sheet.goalies])
    names.set(p.playerRef, p.name);
  const nameOf = (ref: string | undefined) =>
    ref ? name(names.get(ref) ?? ref.replace(/^name:/, "")) : "";
  // Goals for our side only: an upload has no rows for the other team.
  const goals = sheet.goals
    .filter((g) => g.side === side)
    .map(
      (g) =>
        `${g.period} ${g.clock} ${nameOf(g.scorerRef)} ${g.assistRefs.map(nameOf).join(", ")}`,
    );
  return [...lines.values()].sort().concat(goals.sort());
}

/** The statistics and goals as stored, so a stored upload can be compared with the league's sheet. */
function storedSheet(
  sql: Sql,
  game: SheetGame,
  side: Side,
  ourRef: string,
): LeagueSheetRecord {
  const rows = sql
    .exec<{
      player_ref: string;
      league_team_ref: string;
      sheet_name: string;
      sheet_number: string;
      goalie: number;
      goals: number | null;
      assists: number | null;
      pim: number | null;
      goals_against: number | null;
    }>(
      "SELECT * FROM game_player_stats WHERE provider = ? AND league_ref = ? AND game_ref = ? ORDER BY player_ref",
      game.provider,
      game.league_ref,
      game.game_ref,
    )
    .toArray()
    .filter((r) => r.league_team_ref === ourRef);
  return {
    gameRef: game.game_ref,
    sections: { goals: false, dressed: false, stats: false, penalties: false },
    complete: true,
    teams: [],
    dressed: [],
    players: rows
      .filter((r) => r.goals !== null)
      .map((r) => ({
        side,
        playerRef: r.player_ref,
        name: r.sheet_name,
        number: r.sheet_number,
        goals: r.goals ?? 0,
        assists: r.assists ?? 0,
        pim: r.pim ?? 0,
      })),
    goalies: rows
      .filter((r) => r.goalie && r.goals === null)
      .map((r) => ({
        side,
        playerRef: r.player_ref,
        name: r.sheet_name,
        number: r.sheet_number,
        shotsAgainst: 0,
        goalsAgainst: r.goals_against ?? 0,
        saves: 0,
        minutes: "",
      })),
    goals: sql
      .exec<{
        seq: number;
        league_team_ref: string;
        period: string;
        clock: string;
        scorer_ref: string | null;
        assist1_ref: string | null;
        assist2_ref: string | null;
      }>(
        "SELECT seq, league_team_ref, period, clock, scorer_ref, assist1_ref, assist2_ref FROM game_goals WHERE provider = ? AND league_ref = ? AND game_ref = ? ORDER BY seq",
        game.provider,
        game.league_ref,
        game.game_ref,
      )
      .toArray()
      .map((g) => ({
        seq: g.seq,
        side: g.league_team_ref === ourRef ? side : other(side),
        period: g.period as "1" | "2" | "3" | "OT" | "",
        clock: g.clock,
        ...(g.scorer_ref ? { scorerRef: g.scorer_ref } : {}),
        assistRefs: [g.assist1_ref, g.assist2_ref].filter(
          (r): r is string => r !== null,
        ),
      })),
    penalties: [],
  };
}

const other = (side: Side): Side => (side === "home" ? "away" : "home");

/** Who the stored sheet of the game came from: its lines, else its goals (a sheet with no players still has a source). */
const sourceOf = (sql: Sql, game: SheetGame) =>
  sql
    .exec<{ source: string }>(
      `SELECT source FROM (
         SELECT source, 0 AS part FROM game_player_stats WHERE provider = ?1 AND league_ref = ?2 AND game_ref = ?3
         UNION ALL
         SELECT source, 1 AS part FROM game_goals WHERE provider = ?1 AND league_ref = ?2 AND game_ref = ?3
       ) ORDER BY part LIMIT 1`,
      game.provider,
      game.league_ref,
      game.game_ref,
    )
    .toArray()[0]?.source;

/** Whether this team's own Captain uploaded the stored sheet: the other team's game of the same league game does not count. */
const uploadedBy = (sql: Sql, game: SheetGame, ours: string) =>
  sql
    .exec(
      "SELECT 1 FROM game_player_stats WHERE provider = ? AND league_ref = ? AND game_ref = ? AND source = 'upload' AND league_team_ref = ? LIMIT 1",
      game.provider,
      game.league_ref,
      game.game_ref,
      ours,
    )
    .toArray().length > 0;

/**
 * Replaces the game's statistics and goals with the sheet's, once per distinct sheet: the same sheet again writes
 * nothing. A section the sheet lacks never clears the rows already stored for it.
 */
function writeStats(
  sql: Sql,
  game: SheetGame,
  sheet: LeagueSheetRecord,
  source: "league" | "upload",
  refOf: (side: Side) => string,
  now: number,
  ourRef: string,
) {
  const hash = hashOf(
    JSON.stringify([sheet.players, sheet.goalies, sheet.goals, source]),
  );
  // An upload is one team's sheet and replaces only that team's rows; the league's replaces the game's.
  const team = source === "upload" ? ourRef : null;
  const stored = sql
    .exec<{ hash: string }>(
      "SELECT sheet_hash AS hash FROM game_player_stats WHERE provider = ?1 AND league_ref = ?2 AND game_ref = ?3 AND (?4 IS NULL OR league_team_ref = ?4) LIMIT 1",
      game.provider,
      game.league_ref,
      game.game_ref,
      team,
    )
    .toArray()[0]?.hash;
  if (stored === hash) return;
  const key = [game.provider, game.league_ref, game.game_ref] as const;
  if (sheet.sections.stats)
    writeLines(sql, key, sheet, source, refOf, hash, now, team);
  if (sheet.sections.goals) writeGoals(sql, key, sheet, source, refOf, team);
}

function writeLines(
  sql: Sql,
  key: readonly [string, string, string],
  sheet: LeagueSheetRecord,
  source: "league" | "upload",
  refOf: (side: Side) => string,
  hash: string,
  now: number,
  team: string | null,
) {
  sql.exec(
    "DELETE FROM game_player_stats WHERE provider = ?1 AND league_ref = ?2 AND game_ref = ?3 AND (?4 IS NULL OR league_team_ref = ?4)",
    ...key,
    team,
  );
  type Line = {
    side: Side;
    name: string;
    number: string;
    goalie: boolean;
    goals: number | null;
    assists: number | null;
    pim: number | null;
    shots: number | null;
    against: number | null;
    saves: number | null;
    minutes: string | null;
  };
  const lines = new Map<string, Line>();
  for (const p of sheet.players)
    lines.set(p.playerRef, {
      side: p.side,
      name: p.name,
      number: p.number,
      goalie: false,
      goals: p.goals,
      assists: p.assists,
      pim: p.pim,
      shots: null,
      against: null,
      saves: null,
      minutes: null,
    });
  // Per-goalie lines come from the stats section only (5.7).
  for (const g of sheet.goalies) {
    const line = lines.get(g.playerRef);
    lines.set(g.playerRef, {
      side: g.side,
      name: g.name,
      number: g.number,
      goalie: true,
      goals: line?.goals ?? null,
      assists: line?.assists ?? null,
      pim: line?.pim ?? null,
      shots: g.shotsAgainst,
      against: g.goalsAgainst,
      saves: g.saves,
      minutes: g.minutes,
    });
  }
  for (const [ref, l] of lines) {
    sql.exec(
      `INSERT OR IGNORE INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, sheet_number, goalie, goals, assists, pim, shots_against, goals_against, saves, minutes, source, sheet_hash, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...key,
      ref,
      refOf(l.side),
      l.name,
      l.number,
      l.goalie ? 1 : 0,
      l.goals,
      l.assists,
      l.pim,
      l.shots,
      l.against,
      l.saves,
      l.minutes,
      source,
      hash,
      now,
    );
    // A league id is a player of the league; a name ref is only what a sheet printed.
    if (!ref.startsWith("name:") && key[0] !== LOCAL)
      sql.exec(
        "INSERT OR IGNORE INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES (?, ?, ?, ?, ?)",
        key[0],
        key[1],
        ref,
        l.name,
        now,
      );
  }
}

function writeGoals(
  sql: Sql,
  key: readonly [string, string, string],
  sheet: LeagueSheetRecord,
  source: "league" | "upload",
  refOf: (side: Side) => string,
  team: string | null,
) {
  const rows = sheet.goals.map((goal) => [
    goal.seq,
    refOf(goal.side),
    goal.period,
    goal.clock,
    goal.scorerRef ?? null,
    goal.assistRefs[0] ?? null,
    goal.assistRefs[1] ?? null,
    goal.strength ?? "",
    source,
  ]);
  // A sheet with no statistics has no hash to compare: the same goals again write nothing.
  // A team's rows are numbered after the other team's, so their numbers are not compared.
  const numbered = team === null ? 0 : 1;
  const stored = sql
    .exec(
      "SELECT seq, league_team_ref, period, clock, scorer_ref, assist1_ref, assist2_ref, strength, source FROM game_goals WHERE provider = ?1 AND league_ref = ?2 AND game_ref = ?3 AND (?4 IS NULL OR league_team_ref = ?4) ORDER BY seq",
      ...key,
      team,
    )
    .toArray()
    .map((row) => Object.values(row).slice(numbered));
  if (
    JSON.stringify(stored) ===
    JSON.stringify(rows.map((row) => row.slice(numbered)))
  )
    return;
  sql.exec(
    "DELETE FROM game_goals WHERE provider = ?1 AND league_ref = ?2 AND game_ref = ?3 AND (?4 IS NULL OR league_team_ref = ?4)",
    ...key,
    team,
  );
  const offset = sql
    .exec<{ n: number }>(
      "SELECT COALESCE(MAX(seq), 0) AS n FROM game_goals WHERE provider = ? AND league_ref = ? AND game_ref = ?",
      ...key,
    )
    .one().n;
  for (const [seq, ...row] of rows)
    sql.exec(
      `INSERT INTO game_goals (provider, league_ref, game_ref, seq, league_team_ref, period, clock, scorer_ref, assist1_ref, assist2_ref, strength, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...key,
      offset + Number(seq),
      ...row,
    );
}

/** Who dressed for the team: matched by exact name among the team's own league players, never by number (5.7). */
function matchDressed(
  sql: Sql,
  game: SheetGame,
  sheet: LeagueSheetRecord,
  side: Side,
  ours: string,
) {
  const dressed =
    sheet.sections.dressed && sheet.dressed.length
      ? sheet.dressed.filter((d) => d.side === side)
      : [
          ...sheet.players.filter((p) => p.side === side),
          ...sheet.goalies.filter(
            (g) =>
              g.side === side &&
              !sheet.players.some((p) => p.playerRef === g.playerRef),
          ),
        ].map((p) => ({ name: p.name, number: p.number }));
  const candidates = new Map<string, Set<string>>();
  const add = (name: string, ref: string) => {
    const key = normalizeName(name);
    if (!key) return;
    candidates.set(key, (candidates.get(key) ?? new Set()).add(ref));
  };
  for (const p of [...sheet.players, ...sheet.goalies])
    if (p.side === side && !p.playerRef.startsWith("name:"))
      add(p.name, p.playerRef);
  for (const r of sql
    .exec<{ ref: string; name: string }>(
      "SELECT r.player_ref AS ref, p.name FROM league_roster r JOIN league_players p ON p.provider = r.provider AND p.league_ref = r.league_ref AND p.player_ref = r.player_ref WHERE r.provider = ? AND r.league_ref = ? AND r.season_ref = ? AND r.league_team_ref = ? AND r.removed_at IS NULL",
      game.provider,
      game.league_ref,
      game.season_ref ?? "",
      ours,
    )
    .toArray())
    add(r.name, r.ref);
  const people = new Set<string>();
  const unmatched: { name: string; number: string; subject: string }[] = [];
  const seen = new Map<string, number>();
  for (const d of dressed) {
    const key = normalizeName(d.name);
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    const refs = [...(candidates.get(key) ?? [])];
    const twice = dressed.filter((x) => normalizeName(x.name) === key).length;
    if (refs.length !== 1 || twice > 1) {
      unmatched.push({
        name: d.name,
        number: d.number,
        subject: `${game.id}:${key}${n > 1 ? `:${n}` : ""}`,
      });
      continue;
    }
    const person = sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM player_league_links WHERE provider = ? AND league_ref = ? AND player_ref = ? AND conflict IS NULL",
        game.provider,
        game.league_ref,
        refs[0] as string,
      )
      .toArray()[0]?.person_id;
    // Not linked yet: the league player row stands, and player matching suggests the link.
    if (person) people.add(person);
  }
  return { people, unmatched, count: dressed.length };
}

/** Whether a module-level notice may go out for this game: Teams on, not broken, and the game's season started. */
function alertsOn(core: Core, gameId: string) {
  return (
    moduleOn(modulesOf(core.storage), "team") &&
    !teamBroken(core) &&
    gameSeasonStarted(core.storage.sql, gameId)
  );
}

const MARK_WORDS: Record<NonNullable<Mark["status"]>, string> = {
  here: "Marked here",
  late: "Marked late",
  no_show: "Marked no-show",
  excused: "Marked excused",
};
const MARK_EMOJI = {
  here: "roll_here",
  late: "roll_late",
  no_show: "roll_noshow",
  excused: "roll_excused",
} as const;

/** The alert's title and line: one player, every fact in words beside its emoji, each row under 40 characters. */
export function sheetAlertText(
  name: string,
  status: NonNullable<Mark["status"]>,
  disagreement: NonNullable<Mark["disagreement"]>,
) {
  // Cut on whole characters: a code unit cut would split an emoji or an accent.
  const chars = [...new Intl.Segmenter().segment(name)];
  const short =
    chars.length > 16
      ? `${chars
          .slice(0, 15)
          .map((c) => c.segment)
          .join("")}…`
      : name;
  return {
    title: sheetDiffersTitle(escapeMarkdown(short)),
    lines: [
      `${textEmoji(MARK_EMOJI[status])} ${MARK_WORDS[status]} · ${
        disagreement === "sheet-played"
          ? `${textEmoji("roll_here")} sheet says played`
          : `${textEmoji("roll_noshow")} not on sheet`
      }`,
    ],
  };
}

const alertKey = (personId: string, disagreement: string) =>
  `${personId}:${disagreement}`;

/** The alerts of a person's earlier disagreement on this game end when the sheet no longer disagrees that way. */
function endAlerts(
  core: Core,
  gameId: string,
  personId: string,
  keep: string | null,
  now: number,
) {
  for (const row of core.storage.sql
    .exec<{ id: string; detail: string }>(
      "SELECT id, detail FROM ca_alerts WHERE kind = 'sheet-differs' AND game_id = ? AND resolved_at IS NULL",
      gameId,
    )
    .toArray()) {
    const key = (JSON.parse(row.detail) as { key?: string }).key ?? "";
    if (key.startsWith(`${personId}:`) && key !== keep)
      resolveAlert(core, row.id, now, undefined, "person");
  }
}

/**
 * Attendance from a complete sheet (5.7): with no roll call every linked dressed player is here; with one, only the
 * unmarked are filled, a Captain's mark is never overwritten, `sheet_played` is stored on every row and a mark the
 * sheet contradicts is flagged once, with one alert to the Captains.
 */
function applyAttendance(
  core: Core,
  game: SheetGame,
  played: Set<string>,
  unsure: boolean,
  now: number,
) {
  const sql = core.storage.sql;
  const marks = new Map(
    sql
      .exec<Mark>(
        "SELECT person_id, status, source, sheet_played, disagreement FROM attendance WHERE game_id = ?",
        game.id,
      )
      .toArray()
      .map((m) => [m.person_id, m]),
  );
  // A re-check clears the mark the sheet gave a player no longer on it. The row stays, through the same write the
  // Game Day API uses, so its version moves and a queued Captain op conflicts.
  for (const m of marks.values())
    if (m.source === "game-sheet" && !played.has(m.person_id)) {
      writeMark(
        sql,
        game,
        m.person_id,
        null,
        "game-sheet",
        "league",
        now,
        null,
      );
      sql.exec(
        "UPDATE attendance SET sheet_played = ?, disagreement = NULL WHERE game_id = ? AND person_id = ?",
        unsure ? null : 0,
        game.id,
        m.person_id,
      );
      marks.set(m.person_id, {
        ...m,
        status: null,
        sheet_played: unsure ? null : 0,
        disagreement: null,
      });
    }
  for (const person of played) {
    const m = marks.get(person);
    if (m && m.status !== null && m.source !== "game-sheet") continue;
    if (m?.status === "here" && m.sheet_played === 1) continue;
    writeMark(sql, game, person, "here", "game-sheet", "league", now, null);
    sql.exec(
      "UPDATE attendance SET sheet_played = 1, disagreement = NULL WHERE game_id = ? AND person_id = ?",
      game.id,
      person,
    );
  }
  const alerts = alertsOn(core, game.id);
  for (const m of marks.values()) {
    if (m.status === null || m.source === "game-sheet") continue;
    const sp = played.has(m.person_id) ? 1 : unsure ? null : 0;
    const disagreement =
      sp === 1 && (m.status === "no_show" || m.status === "excused")
        ? "sheet-played"
        : sp === 0 && (m.status === "here" || m.status === "late")
          ? "sheet-absent"
          : null;
    if (sp !== m.sheet_played || disagreement !== m.disagreement)
      sql.exec(
        `UPDATE attendance SET sheet_played = ?, disagreement = ?,
           resolved_by = CASE WHEN disagreement IS ? THEN resolved_by END,
           resolved_at = CASE WHEN disagreement IS ? THEN resolved_at END
         WHERE game_id = ? AND person_id = ?`,
        sp,
        disagreement,
        disagreement,
        disagreement,
        game.id,
        m.person_id,
      );
    endAlerts(
      core,
      game.id,
      m.person_id,
      disagreement ? alertKey(m.person_id, disagreement) : null,
      now,
    );
    if (!disagreement || !alerts) continue;
    const name = nameOf(sql, m.person_id);
    raiseAlert(core, {
      kind: "sheet-differs",
      teamId: game.team_id,
      gameId: game.id,
      key: alertKey(m.person_id, disagreement),
      about: [m.person_id],
      ...sheetAlertText(name, m.status, disagreement),
      mention: false,
      now,
    });
  }
}

/** A league sheet whose score is not the one a Captain entered is held as the schedule's would be (5.8). */
function askScore(
  run: Run,
  game: SheetGame,
  sheet: LeagueSheetRecord,
  side: Side,
) {
  const [entered] = run.sql
    .exec<{
      goals_for: number;
      goals_against: number;
      decided_in: string | null;
      result: string | null;
    }>(
      "SELECT goals_for, goals_against, decided_in, result FROM games WHERE id = ? AND result_source = 'ca'",
      game.id,
    )
    .toArray();
  if (!entered || !sheet.score) return;
  const goalsFor = sheet.score[side];
  const goalsAgainst = sheet.score[side === "home" ? "away" : "home"];
  if (goalsFor === entered.goals_for && goalsAgainst === entered.goals_against)
    return;
  const overtime = sheet.goals.some((goal) => goal.period === "OT");
  review(
    run,
    {
      kind: "result",
      subject: `game:${game.id}`,
      gameId: game.id,
      teamId: game.team_id,
    },
    {
      for: goalsFor,
      against: goalsAgainst,
      decidedIn: overtime ? "OT" : "REG",
      result:
        goalsFor > goalsAgainst
          ? "W"
          : goalsFor === goalsAgainst
            ? "T"
            : overtime
              ? "OTL"
              : "L",
    },
    {
      for: entered.goals_for,
      against: entered.goals_against,
      decidedIn: entered.decided_in,
      result: entered.result,
    },
  );
}

/**
 * Applies a sheet to one team's game in the caller's transaction. A league sheet replaces an upload it equals and is
 * held as one `sheet` review row when it differs (5.8); names that match no one, or more than one, become `dressed`
 * rows and are never guessed. The same sheet again changes nothing. A `decided` sheet (Use league) skips the hold.
 */
export function applySheet(
  core: Core,
  game: SheetGame,
  sheet: LeagueSheetRecord,
  source: "league" | "upload",
  now: number,
  decided = false,
): ApplyResult {
  const sql = core.storage.sql;
  const result = emptyResult();
  const run: Run = {
    sql,
    provider: game.provider,
    league: game.league_ref,
    now,
    zone: teamZone(sql, game.team_id, game.provider),
    result,
    ...(source === "upload" ? { upload: true } : {}),
  };
  const refs = refsOf(sql, game, sheet.teams);
  const ours = sheet.teams.find((t) => t.side === refs.side)?.leagueTeamRef;
  // A sheet naming the other side as ours would put the team's attendance on the wrong players.
  if (source === "league" && ours && refs.ours && ours !== refs.ours) {
    result.warnings.push("sheet: the team is not in this game");
    return result;
  }
  // An incomplete sheet changes nothing (5.7): what is stored stays until the whole sheet is in.
  if (!sheet.complete) return result;
  // A film order that waits for this sheet goes out now, not after the pause between two passes.
  core.storage.kv.delete("film-ran");
  if (source === "league" && !decided) askScore(run, game, sheet, refs.side);
  if (source === "league" && !decided) {
    const open = openRow(sql, "sheet", game.id, "");
    if (uploadedBy(sql, game, refs.ours) || open) {
      const league = linesOf(sheet, refs.side);
      const yours = linesOf(
        storedSheet(sql, game, refs.side, refs.ours),
        refs.side,
      );
      const held = review(
        run,
        {
          kind: "sheet",
          subject: game.id,
          gameId: game.id,
          teamId: game.team_id,
          extra: { sheet },
        },
        league,
        yours,
      );
      if (held !== "agree") return result;
    }
  }
  writeStats(sql, game, sheet, source, refs.ref, now, refs.ours);
  markDirty(sql, game.team_id, now);
  applyPenalties(core, game, sheet, refs.side, source, now);
  // A hand-made game has no league roster and no attendance to change: its lines are matched to the team's own players.
  if (game.provider === LOCAL) {
    matchLocalLines(sql, game, sheet, refs.side);
    recountGame(sql, game.id, now);
    return result;
  }
  const { people, unmatched, count } = matchDressed(
    sql,
    game,
    sheet,
    refs.side,
    refs.ours,
  );
  if (!count) return result;
  const subjects = new Set<string>();
  for (const u of unmatched) {
    subjects.add(u.subject);
    review(
      run,
      {
        kind: "dressed",
        subject: u.subject,
        gameId: game.id,
        teamId: game.team_id,
      },
      `Sheet: ${u.name}${u.number ? ` #${u.number}` : ""}`,
      null,
    );
  }
  // A re-check that no longer lists a name closes its row.
  for (const row of sql
    .exec<{ id: string; subject: string }>(
      "SELECT id, subject FROM league_review WHERE kind = 'dressed' AND game_id = ? AND decision IS NULL",
      game.id,
    )
    .toArray())
    if (!subjects.has(row.subject)) {
      const open = openRow(sql, "dressed", row.subject, "");
      if (open) closeRow(run, open);
    }
  applyAttendance(core, game, people, unmatched.length > 0, now);
  recountGame(core.storage.sql, game.id, now);
  // A sheet arriving late edits the finished card in place.
  core.storage.sql.exec(
    "UPDATE posts SET revision = revision + 1 WHERE module = 'team' AND id = ?",
    `game:${game.id}:card`,
  );
  return result;
}

/**
 * A game-sheet page delivered by the feed: staged by its source, and the game's sheet applied again. A source may ask
 * for more pages now. Returns the reason a job settles without a page (not published yet), or null.
 */
export function sheetResponse(
  core: Core,
  kind: string,
  payload: JobPayload,
  response: FeedResponse,
  now: number,
): string | null {
  if (response.status === 404 || response.status === 410)
    return "not published";
  const sql = core.storage.sql;
  const game = gameOf(sql, payload.gameId);
  if (!game) return "no game";
  if (
    game.season_ref &&
    seasonRemoved(sql, game.provider, game.league_ref, game.season_ref)
  )
    return "season gone";
  const key = stageKey(game.provider, game.league_ref, game.game_ref);
  const sheetOf = leagueSource(game.provider)?.sheet;
  if (!key || !sheetOf) return "no source";
  const before = core.storage.kv.get<object>(key) ?? {};
  const page = payload.page ?? "";
  const round = payload.round ?? "final";
  // A page that does not fully parse throws: everything rolls back, so nothing is staged or applied.
  const { staged, ask } = sheetOf.stage({
    staged: before,
    page,
    body: response.body,
    round,
    sides: refsOf(sql, game, sheetOf.compose(game.game_ref, before).teams)
      .sides,
  });
  core.storage.kv.put(key, staged);
  // A changed sheet is asked for again for every game in this server that it belongs to (both teams when both are
  // here); the feed shares the one fetch.
  if (ask.length)
    for (const mine of sql
      .exec<SheetGame>(
        "SELECT id, team_id, provider, league_ref, season_ref, game_ref, home, opponent_ref, roll_call_confirmed_at FROM games g WHERE provider = ? AND league_ref = ? AND game_ref = ? AND archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM league_seasons s WHERE s.provider=g.provider AND s.league_ref=g.league_ref AND s.season_ref=g.season_ref AND s.removed_at IS NOT NULL)",
        game.provider,
        game.league_ref,
        game.game_ref,
      )
      .toArray())
      for (const other of ask)
        sql.exec(
          "INSERT OR IGNORE INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES (?, ?, ?, ?, ?, 2, 'due', ?)",
          `${kind}:${mine.id}:${round}:${other}`,
          mine.team_id,
          kind,
          JSON.stringify({
            ...payload,
            leagueTeamRef: refsOf(sql, mine, []).ours,
            seasonRef: mine.season_ref ?? payload.seasonRef,
            gameId: mine.id,
            page: other,
          }),
          now,
          now,
        );
  applySheet(core, game, sheetOf.compose(game.game_ref, staged), "league", now);
  return null;
}

/** An uploaded game sheet for one of the team's games, a hand-made one included (5.8): applied as `upload` until the league's sheet is in. */
export function uploadSheet(
  core: Core,
  gameId: string,
  teamId: string,
  sheet: LeagueSheetRecord,
  now: number,
  side?: Side,
): ApplyResult {
  const game = gameOf(core.storage.sql, gameId);
  if (!game || game.team_id !== teamId) throw new InputError("Game not found.");
  if (game.home === null && side) game.home = side === "home" ? 1 : 0;
  if (sourceOf(core.storage.sql, game) === "league")
    throw new InputError("The league’s sheet is already in.", "file");
  if (
    core.storage.sql
      .exec("SELECT 1 FROM games WHERE id = ? AND starts_at > ?", gameId, now)
      .toArray().length
  )
    throw new InputError("Upload the sheet once the game has started.", "file");
  checkPlayers(core.storage.sql, game, sheet);
  const warnings = heldByOtherSide(core.storage.sql, game, sheet);
  const result = applySheet(core, game, sheet, "upload", now);
  return { ...result, warnings: [...warnings, ...result.warnings] };
}

/** Rows named in one refusal: enough to fix a file without filling the screen. */
const ROWS_NAMED = 5;

const refsNamed = (sheet: LeagueSheetRecord) =>
  new Set(
    [
      ...sheet.players.map((p) => p.playerRef),
      ...sheet.goalies.map((g) => g.playerRef),
      ...sheet.goals.flatMap((g) => [g.scorerRef, ...g.assistRefs]),
      ...sheet.penalties.map((p) => p.playerRef),
    ].filter((ref): ref is string => !!ref),
  );

/** Where a ref stands in the uploaded file, for the parsers that say. */
const rowsNaming = (sheet: LeagueSheetRecord, ref: string) =>
  (sheet as { rows?: Record<string, number[]> }).rows?.[ref] ?? [];

/**
 * An uploaded sheet names only the team's players for that season and the people in the game, substitutes
 * included. A printed name that is nobody's link stays a name. Checked before anything is written.
 */
function checkPlayers(sql: Sql, game: SheetGame, sheet: LeagueSheetRecord) {
  const ours = refsOf(sql, game, sheet.teams).ours;
  const people = new Set(gamePeople(sql, game));
  const rostered = (ref: string) =>
    sql
      .exec(
        "SELECT 1 FROM league_roster WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ? AND player_ref = ?",
        game.provider,
        game.league_ref,
        game.season_ref ?? "",
        ours,
        ref,
      )
      .toArray().length > 0;
  // A hand-made game may later be adopted by a league game, so its refs are read under the team's leagues.
  const linked = (ref: string) =>
    sql
      .exec<{ person_id: string }>(
        `SELECT person_id FROM player_league_links WHERE player_ref = ?1 AND (
           (provider = ?2 AND league_ref = ?3) OR (?2 = ?4 AND EXISTS (SELECT 1 FROM team_league_links t
             WHERE t.team_id = ?5 AND t.provider = player_league_links.provider AND t.league_ref = player_league_links.league_ref)))`,
        ref,
        game.provider,
        game.league_ref,
        LOCAL,
        game.team_id,
      )
      .toArray();
  const bad = [...refsNamed(sheet)].filter((ref) => {
    if (rostered(ref)) return false;
    const links = linked(ref);
    return links.length
      ? !links.every((link) => people.has(link.person_id))
      : !ref.startsWith("name:");
  });
  if (!bad.length) return;
  const named = bad.slice(0, ROWS_NAMED).map((ref) => {
    const rows = rowsNaming(sheet, ref);
    const who = ref.replace(/^name:/, "");
    return rows.length ? `${who} (row ${rows.join(", ")})` : who;
  });
  throw new InputError(`Not in this game: ${named.join("; ")}.`, "file");
}

/** Lines the other team of the game already holds are left as they are, and the uploader is told. */
function heldByOtherSide(sql: Sql, game: SheetGame, sheet: LeagueSheetRecord) {
  const ours = refsOf(sql, game, sheet.teams).ours;
  const held = new Set(
    sql
      .exec<{ ref: string }>(
        "SELECT player_ref AS ref FROM game_player_stats WHERE provider = ? AND league_ref = ? AND game_ref = ? AND league_team_ref != ?",
        game.provider,
        game.league_ref,
        game.game_ref,
        ours,
      )
      .toArray()
      .map((row) => row.ref),
  );
  return [...sheet.players, ...sheet.goalies]
    .filter((line) => held.has(line.playerRef))
    .map((line) => `${line.name}: already on the other team’s sheet`);
}

/** The side of the team in a game, for parsing an uploaded sheet. */
export function sheetGame(sql: Sql, gameId: string, teamId: string) {
  const game = gameOf(sql, gameId);
  if (!game || game.team_id !== teamId) return null;
  return {
    gameRef: game.game_ref,
    side:
      game.home === null && game.provider !== LOCAL
        ? null
        : ((game.home ? "home" : "away") as Side),
    /** A hand-made game, which needs no league link. */
    manual: game.provider === LOCAL,
  };
}

/** Use league on a held `sheet` row: the whole sheet is applied as an automatic apply would, past the hold. */
export function takeLeagueSheet(
  core: Core,
  gameId: string | null,
  sheet: LeagueSheetRecord,
  now: number,
) {
  const game = gameOf(core.storage.sql, gameId ?? undefined);
  if (!game) throw new InputError("Game not found.");
  // A source with no sheet applies nothing, so the row stays open rather than marked decided.
  if (!leagueSource(game.provider)?.sheet)
    throw new InputError("That change can’t be decided here.");
  applySheet(
    core,
    game,
    reviveSheet(game.provider, sheet),
    "league",
    now,
    true,
  );
}

/** Use league on a `dressed` row: the person picked is marked here from the sheet, unless a Captain already marked them. */
export function takeDressed(
  sql: Sql,
  gameId: string | null,
  teamId: string | null,
  personId: string | undefined,
  now: number,
) {
  if (!gameId || !personId) throw new InputError("Choose a player.", "target");
  if (
    !teamId ||
    !isOnTeam(sql, { captainRoleId: "", alternateRoleId: "" }, personId, teamId)
  )
    throw new InputError("Choose a player.", "target");
  const game = gameOf(sql, gameId);
  if (!game) throw new InputError("Game not found.");
  const row = sql
    .exec<Mark>(
      "SELECT person_id, status, source, sheet_played, disagreement FROM attendance WHERE game_id = ? AND person_id = ?",
      gameId,
      personId,
    )
    .toArray()[0];
  if (!row || row.status === null || row.source === "game-sheet")
    writeMark(sql, game, personId, "here", "game-sheet", "league", now, null);
  sql.exec(
    "UPDATE attendance SET sheet_played = 1 WHERE game_id = ? AND person_id = ?",
    gameId,
    personId,
  );
  recountGame(sql, gameId, now);
}

/**
 * Use sheet or Keep ours on a sheet-differs alert: Use sheet marks a player the sheet says dressed as here and leaves
 * a player it does not list as marked; either choice records who resolved it and when. False when there is nothing to decide.
 */
export function chooseSheet(
  sql: Sql,
  gameId: string,
  key: string,
  choice: "use-sheet" | "keep-mine",
  actorId: string,
  now: number,
): "here" | "kept" | null {
  const at = key.lastIndexOf(":");
  const personId = key.slice(0, at);
  const disagreement = key.slice(at + 1);
  const row = sql
    .exec<Mark & { resolved_at: number | null }>(
      "SELECT * FROM attendance WHERE game_id = ? AND person_id = ? AND disagreement = ?",
      gameId,
      personId,
      disagreement,
    )
    .toArray()[0];
  if (!row || row.resolved_at !== null) return null;
  if (choice === "keep-mine") {
    sql.exec(
      "UPDATE attendance SET resolved_by = ?, resolved_at = ? WHERE game_id = ? AND person_id = ?",
      actorId,
      now,
      gameId,
      personId,
    );
    return "kept";
  }
  // A player the sheet leaves off is never made a no-show by it: only a line saying they dressed changes a mark.
  if (disagreement !== "sheet-played") {
    sql.exec(
      "UPDATE attendance SET resolved_by = ?, resolved_at = ? WHERE game_id = ? AND person_id = ?",
      actorId,
      now,
      gameId,
      personId,
    );
    return "kept";
  }
  sql.exec(
    "UPDATE attendance SET status = 'here', recorded_by = ?, recorded_at = ?, resolved_by = ?, resolved_at = ?, version = version + 1 WHERE game_id = ? AND person_id = ?",
    actorId,
    now,
    actorId,
    now,
    gameId,
    personId,
  );
  recountGame(sql, gameId, now);
  markGameDirty(sql, gameId, now);
  return "here";
}

/**
 * Names the person of each line of a hand-made game's sheet, the way an uploaded roster finds a player: among the
 * team's own players by name, the number settling a tie. A line that matches nobody stays unlinked.
 */
function matchLocalLines(
  sql: Sql,
  game: SheetGame,
  sheet: LeagueSheetRecord,
  side: Side,
) {
  const members = new Set(
    teamMembership(sql, game.team_id).map((entry) => entry.personId),
  );
  const pool = livePool(sql).filter((p) => members.has(p.id));
  const index = indexOf(pool);
  const key = [game.provider, game.league_ref, game.game_ref] as const;
  sql.exec(
    "UPDATE game_player_stats SET person_id = NULL WHERE provider = ? AND league_ref = ? AND game_ref = ?",
    ...key,
  );
  for (const p of [...sheet.players, ...sheet.goalies]) {
    if (p.side !== side) continue;
    const found = match(index, {
      line: 0,
      name: p.name,
      number: p.number,
      discord: "",
      cells: { C: "", W: "", D: "", G: "" },
    });
    if (!("id" in found)) continue;
    // A shirt number that conflicts with the player's known one is another player.
    const known = pool.find((person) => person.id === found.id)?.number;
    if (known && p.number && !sameNumber(known, p.number)) continue;
    sql.exec(
      "UPDATE game_player_stats SET person_id = ? WHERE provider = ? AND league_ref = ? AND game_ref = ? AND player_ref = ?",
      found.id,
      ...key,
      p.playerRef,
    );
  }
}

/**
 * A league game adopting a hand-made one: the sheet rows kept under the local keys move to the league's, with the
 * team refs of the two sides, once. Where the league's own rows for this team are already there, they stand and the
 * local rows go; a league sheet that differs from the upload is then held for a decision, as it is when it arrives
 * after one. The other team's rows are never touched. Safe to run again: nothing is left under the local keys.
 */
export function rekeySheet(
  sql: Sql,
  manualId: string,
  leagueId: string,
  now: number,
) {
  const league = gameOf(sql, leagueId);
  if (!league || league.provider === LOCAL) return false;
  // Without a link the team has no ref in the league's rows: the rows stay as they are.
  const ours = refsOf(sql, league, []).ours;
  if (!ours) return false;
  const local: SheetGame = {
    ...league,
    id: manualId,
    provider: LOCAL,
    league_ref: league.team_id,
    game_ref: manualId,
  };
  const from = [local.provider, local.league_ref, local.game_ref] as const;
  const to = [league.provider, league.league_ref, league.game_ref] as const;
  const where = "provider = ? AND league_ref = ? AND game_ref = ?";
  const tables = ["game_player_stats", "game_goals"] as const;
  const rows = (table: string, key: readonly string[], team?: string) =>
    sql
      .exec(
        `SELECT 1 FROM ${table} WHERE ${where}${team === undefined ? "" : " AND league_team_ref = ?"} LIMIT 1`,
        ...key,
        ...(team === undefined ? [] : [team]),
      )
      .toArray().length > 0;
  if (!tables.some((table) => rows(table, from))) return false;
  const { side } = refsOf(sql, league, []);
  const theirs = league.opponent_ref ?? "";
  const mine = tables.some((table) => rows(table, to, ours));
  if (mine) {
    const run: Run = {
      sql,
      provider: league.provider,
      league: league.league_ref,
      now,
      zone: teamZone(sql, league.team_id, league.provider),
      result: emptyResult(),
    };
    const stored = storedSheet(sql, league, side, ours);
    const held = review(
      run,
      {
        kind: "sheet",
        subject: manualId,
        gameId: manualId,
        teamId: league.team_id,
        extra: {
          sheet: {
            ...stored,
            sections: {
              goals: true,
              dressed: false,
              stats: true,
              penalties: false,
            },
          },
        },
      },
      linesOf(stored, side),
      linesOf(storedSheet(sql, local, side, local.team_id), side),
    );
    // The league's sheet and the upload agree, or a person already decided: the league's rows stand.
    if (held !== "held") {
      for (const table of tables)
        sql.exec(`DELETE FROM ${table} WHERE ${where}`, ...from);
      return true;
    }
    // Held: the upload stands in place of the league's rows for this team, as it would had it come first.
    for (const table of tables)
      sql.exec(
        `DELETE FROM ${table} WHERE ${where} AND league_team_ref = ?`,
        ...to,
        ours,
      );
  }
  for (const table of tables) {
    const offset =
      table === "game_goals"
        ? sql
            .exec<{ n: number }>(
              `SELECT COALESCE(MAX(seq), 0) AS n FROM ${table} WHERE ${where}`,
              ...to,
            )
            .one().n
        : 0;
    sql.exec(
      `UPDATE OR IGNORE ${table} SET provider = ?, league_ref = ?, game_ref = ?,
         league_team_ref = CASE league_team_ref WHEN ? THEN ? ELSE ? END${table === "game_goals" ? ", seq = seq + ?" : ""}
       WHERE ${where}`,
      ...to,
      league.team_id,
      ours,
      theirs,
      ...(table === "game_goals" ? [offset] : []),
      ...from,
    );
    sql.exec(`DELETE FROM ${table} WHERE ${where}`, ...from);
  }
  return true;
}

onGameMerged("game_sheet", (sql, from, to, now) => {
  rekeySheet(sql, to, from, now);
});
