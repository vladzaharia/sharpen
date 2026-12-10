import type { Core } from "../../core/module";
import { moduleOn, modulesOf } from "../../core/module-registry";
import { escapeMarkdown } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import { InputError } from "../../errors";
import { raiseAlert, resolveAlert } from "../alerts";
import { recountGame } from "../discipline";
import { teamBroken } from "../discord";
import { writeMark } from "../gameday";
import { applyPenalties } from "../penalties";
import { gameSeasonStarted } from "../posts";
import { teamZone } from "./active";
import type { FeedResponse, LeagueSheetRecord, Side } from "./provider";
import { stageKey } from "./source";
import {
  parseScoresheet,
  parseSummary,
  parseTeamStats,
  type ScoresheetPage,
  type SummaryPage,
  type TeamStatsPage,
} from "./sources/khl/khl-pages";
import {
  type ApplyResult,
  closeRow,
  type JobPayload,
  openRow,
  type Run,
  review,
} from "./sync";
import { normalizeName, sha256Hex } from "./util";

/** The game sheet (design 5.7, 5.8): league pages staged per game, applied as one sheet to each linked team's game. */

type Sql = Pick<SqlStorage, "exec">;
export type SheetPage = "summary" | "scoresheet" | "team-stats";
export const SHEET_PAGES: SheetPage[] = ["summary", "scoresheet", "team-stats"];
/** The pages of one league game as last fetched: what the next fetch is compared with, and what the sheet is built from. */
type Staged = {
  summary?: { hash: string; page: SummaryPage };
  scoresheet?: { hash: string; page: ScoresheetPage };
  teamStats?: { hash: string; page: TeamStatsPage };
};
type SheetGame = {
  id: string;
  team_id: string;
  provider: string;
  league_ref: string;
  season_ref: string | null;
  game_ref: string;
  home: number;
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

function gameOf(sql: Sql, id: string | undefined): SheetGame | undefined {
  return id
    ? sql
        .exec<SheetGame>(
          "SELECT id, team_id, provider, league_ref, season_ref, game_ref, home, opponent_ref, roll_call_confirmed_at FROM games WHERE id = ? AND game_ref IS NOT NULL AND provider IS NOT NULL",
          id,
        )
        .toArray()[0]
    : undefined;
}

/** The game's two league team refs: ours from the link, theirs from the game or the summary. */
function refsOf(sql: Sql, game: SheetGame, staged: Staged) {
  const ours =
    sql
      .exec<{ ref: string }>(
        "SELECT league_team_ref AS ref FROM team_league_links WHERE team_id = ? AND provider = ? AND league_ref = ? AND conflict IS NULL ORDER BY season_ref = ? DESC, confirmed_at DESC LIMIT 1",
        game.team_id,
        game.provider,
        game.league_ref,
        game.season_ref ?? "",
      )
      .toArray()[0]?.ref ?? "";
  const side: Side = game.home ? "home" : "away";
  const theirs =
    game.opponent_ref ??
    staged.summary?.page.teams.find((t) => t.side !== side)?.leagueTeamRef ??
    "";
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

/** The sheet a league game's staged pages make: statistics from team stats, goals from the summary with the scoresheet's strength. */
function composeSheet(gameRef: string, staged: Staged): LeagueSheetRecord {
  const summary = staged.summary?.page;
  const scoresheet = staged.scoresheet?.page;
  const stats = staged.teamStats?.page;
  const strength = (goal: SummaryPage["goals"][number]) =>
    scoresheet?.goals.find(
      (g) =>
        g.side === goal.side &&
        g.period === goal.period &&
        g.clock === goal.clock,
    )?.type ||
    goal.strength ||
    undefined;
  return {
    gameRef,
    pages: {
      summary: !!summary,
      scoresheet: !!scoresheet,
      teamStats: !!stats,
    },
    teams: summary?.teams ?? [],
    ...(summary?.score ? { score: summary.score } : {}),
    dressed: scoresheet?.dressed ?? [],
    players: (stats?.players ?? []).flatMap((p) =>
      p.side
        ? [
            {
              side: p.side,
              playerRef: p.playerRef,
              name: p.name,
              number: p.number,
              goals: p.goals,
              assists: p.assists,
              pim: p.pim,
            },
          ]
        : [],
    ),
    goalies: (stats?.goalies ?? []).flatMap((g) =>
      g.side
        ? [
            {
              side: g.side,
              playerRef: g.playerRef,
              name: g.name,
              number: g.number,
              shotsAgainst: g.shotsAgainst,
              goalsAgainst: g.goalsAgainst,
              saves: g.saves,
              minutes: g.minutes,
            },
          ]
        : [],
    ),
    goals: (summary?.goals ?? []).map((goal) => {
      const s = strength(goal);
      return {
        seq: goal.seq,
        side: goal.side,
        period: goal.period,
        clock: goal.clock,
        ...(goal.scorerRef ? { scorerRef: goal.scorerRef } : {}),
        assistRefs: goal.assistRefs,
        ...(s ? { strength: s } : {}),
      };
    }),
    penalties: (summary?.penalties ?? []).map((p) => ({
      seq: p.seq,
      side: p.side,
      playerRef: p.playerRef,
      period: p.period,
      clock: p.clock,
      infraction: p.infraction,
      seconds: p.seconds,
    })),
  };
}

/** Whether every staged page parsed whole and the sheet names who dressed: only then does it say who played. */
function stagedComplete(staged: Staged) {
  return (
    !!staged.summary?.page.coverage.complete &&
    !!staged.teamStats?.page.coverage.complete &&
    (!staged.scoresheet || staged.scoresheet.page.coverage.complete)
  );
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
      lines.set(normalizeName(g.name), `${name(g.name)} ${g.goalsAgainst} GA`);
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
    .toArray();
  return {
    gameRef: game.game_ref,
    pages: { summary: false, scoresheet: false, teamStats: false },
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

const sourceOf = (sql: Sql, game: SheetGame) =>
  sql
    .exec<{ source: string }>(
      "SELECT source FROM game_player_stats WHERE provider = ? AND league_ref = ? AND game_ref = ? LIMIT 1",
      game.provider,
      game.league_ref,
      game.game_ref,
    )
    .toArray()[0]?.source;

/** Replaces the game's statistics and goals with the sheet's, once per distinct sheet: the same sheet again writes nothing. */
function writeStats(
  sql: Sql,
  game: SheetGame,
  sheet: LeagueSheetRecord,
  source: "league" | "upload",
  refOf: (side: Side) => string,
  now: number,
) {
  const hash = hashOf(
    JSON.stringify([sheet.players, sheet.goalies, sheet.goals, source]),
  );
  const stored = sql
    .exec<{ hash: string }>(
      "SELECT sheet_hash AS hash FROM game_player_stats WHERE provider = ? AND league_ref = ? AND game_ref = ? LIMIT 1",
      game.provider,
      game.league_ref,
      game.game_ref,
    )
    .toArray()[0]?.hash;
  if (stored === hash) return;
  const key = [game.provider, game.league_ref, game.game_ref] as const;
  sql.exec(
    "DELETE FROM game_player_stats WHERE provider = ? AND league_ref = ? AND game_ref = ?",
    ...key,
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
  // Per-goalie lines come from team stats only (5.7): a scoresheet's goalie line can be the team's totals.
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
      `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, sheet_number, goalie, goals, assists, pim, shots_against, goals_against, saves, minutes, source, sheet_hash, fetched_at)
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
    if (/^\d+$/.test(ref))
      sql.exec(
        "INSERT OR IGNORE INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES (?, ?, ?, ?, ?)",
        game.provider,
        game.league_ref,
        ref,
        l.name,
        now,
      );
  }
  // Goals only when the sheet has them: a league sheet without its summary keeps the goals it had.
  if (source === "upload" || sheet.pages.summary) {
    sql.exec(
      "DELETE FROM game_goals WHERE provider = ? AND league_ref = ? AND game_ref = ?",
      ...key,
    );
    for (const goal of sheet.goals)
      sql.exec(
        `INSERT INTO game_goals (provider, league_ref, game_ref, seq, league_team_ref, period, clock, scorer_ref, assist1_ref, assist2_ref, strength, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ...key,
        goal.seq,
        refOf(goal.side),
        goal.period,
        goal.clock,
        goal.scorerRef ?? null,
        goal.assistRefs[0] ?? null,
        goal.assistRefs[1] ?? null,
        goal.strength ?? "",
        source,
      );
  }
}

/** Who dressed for the team: matched by exact name among the team's own league players, never by number (5.7). */
function matchDressed(
  sql: Sql,
  game: SheetGame,
  sheet: LeagueSheetRecord,
  side: Side,
  ours: string,
) {
  const dressed = sheet.dressed.length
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
    if (p.side === side && /^\d+$/.test(p.playerRef)) add(p.name, p.playerRef);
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
    title: `Attendance differs · ${escapeMarkdown(short)}`,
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
      resolveAlert(core, row.id, now);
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
    const name =
      sql
        .exec<{ name: string }>(
          "SELECT name FROM people WHERE id = ?",
          m.person_id,
        )
        .toArray()[0]?.name ?? "Player";
    raiseAlert(core, {
      kind: "sheet-differs",
      teamId: game.team_id,
      gameId: game.id,
      key: alertKey(m.person_id, disagreement),
      ...sheetAlertText(name, m.status, disagreement),
      mention: false,
      now,
    });
  }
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
  complete: boolean,
  now: number,
  staged: Staged = {},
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
  const refs = refsOf(sql, game, staged);
  const ours = sheet.teams.find((t) => t.side === refs.side)?.leagueTeamRef;
  // A summary naming the other side as ours would put the team's attendance on the wrong players.
  if (source === "league" && ours && refs.ours && ours !== refs.ours) {
    result.warnings.push("sheet: the team is not in this game");
    return result;
  }
  // An incomplete sheet changes nothing (5.7): what is stored stays until the whole sheet is in.
  if (!complete) return result;
  if (source === "league" && !decided) {
    const open = openRow(sql, "sheet", game.id, "");
    if (sourceOf(sql, game) === "upload" || open) {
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
          extra: { sheet, complete },
        },
        league,
        yours,
      );
      if (held !== "agree") return result;
    }
  }
  writeStats(sql, game, sheet, source, refs.ref, now);
  applyPenalties(core, game, sheet, refs.side, source, now);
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
  // A sheet arriving late edits the result post and the finished card in place.
  core.storage.sql.exec(
    "UPDATE posts SET revision = revision + 1 WHERE module = 'team' AND id IN (?, ?)",
    `game:${game.id}:result`,
    `game:${game.id}:card`,
  );
  return result;
}

/** The pages of one league game as staged. */
export const stagedSheet = (
  core: Core,
  provider: string,
  league: string,
  gameRef: string,
) => {
  const key = stageKey(provider, league, gameRef);
  return key ? core.storage.kv.get<Staged>(key) : undefined;
};

/**
 * A game-sheet page delivered by the feed: staged, compared with the last copy, and the game's sheet applied again.
 * A re-check whose summary changed, or whose other pages were never fetched, asks for them now. Returns the reason a
 * job settles without a page (not published yet), or null.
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
  const key = stageKey(game.provider, game.league_ref, game.game_ref);
  if (!key) return "no source";
  const staged = core.storage.kv.get<Staged>(key) ?? {};
  const hash = hashOf(response.body);
  const page = payload.page as SheetPage;
  let changed = false;
  // A page that does not fully parse is a failed attempt: the throw rolls everything back, so nothing is staged or
  // applied, the job system counts it and retries, and the next attempt parses again even though the hash is unchanged.
  const whole = <T extends { coverage: { complete: boolean } }>(
    parsed: T,
  ): T => {
    if (!parsed.coverage.complete)
      throw new Error(`${page} page did not fully parse`);
    return parsed;
  };
  if (page === "summary") {
    changed =
      staged.summary?.hash !== hash || !staged.summary.page.coverage.complete;
    if (changed)
      staged.summary = { hash, page: whole(parseSummary(response.body)) };
  } else if (page === "scoresheet") {
    changed = staged.scoresheet?.hash !== hash;
    if (changed)
      staged.scoresheet = {
        hash,
        page: whole(parseScoresheet(response.body)),
      };
  } else {
    changed = staged.teamStats?.hash !== hash;
    if (changed)
      staged.teamStats = {
        hash,
        page: whole(
          parseTeamStats(response.body, refsOf(sql, game, staged).sides),
        ),
      };
  }
  core.storage.kv.put(key, staged);
  const round = payload.round ?? "final";
  // A changed sheet is asked for again for every game in this server that it belongs to (both teams when both are
  // here); the feed shares the one fetch.
  if (page === "summary" && round !== "final" && round !== "backfill")
    for (const mine of sql
      .exec<SheetGame>(
        "SELECT id, team_id, provider, league_ref, season_ref, game_ref, home, opponent_ref, roll_call_confirmed_at FROM games WHERE provider = ? AND league_ref = ? AND game_ref = ? AND archived_at IS NULL",
        game.provider,
        game.league_ref,
        game.game_ref,
      )
      .toArray())
      for (const other of ["scoresheet", "team-stats"] as const) {
        const have =
          other === "scoresheet" ? staged.scoresheet : staged.teamStats;
        if (!changed && have) continue;
        sql.exec(
          "INSERT OR IGNORE INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES (?, ?, ?, ?, ?, 2, 'due', ?)",
          `${kind}:${mine.id}:${round}:${other}`,
          mine.team_id,
          kind,
          JSON.stringify({
            ...payload,
            leagueTeamRef: refsOf(sql, mine, staged).ours,
            seasonRef: mine.season_ref ?? payload.seasonRef,
            gameId: mine.id,
            page: other,
          }),
          now,
          now,
        );
      }
  const sheet = composeSheet(game.game_ref, staged);
  applySheet(core, game, sheet, "league", stagedComplete(staged), now, staged);
  return null;
}

/** An uploaded game sheet for one of the team's league games (5.8): applied as `upload` until the league's sheet is in. */
export function uploadSheet(
  core: Core,
  gameId: string,
  teamId: string,
  sheet: LeagueSheetRecord,
  complete: boolean,
  now: number,
): ApplyResult {
  const game = gameOf(core.storage.sql, gameId);
  if (!game || game.team_id !== teamId) throw new InputError("Game not found.");
  if (sourceOf(core.storage.sql, game) === "league")
    throw new InputError("The league's sheet is already in.", "file");
  return applySheet(core, game, sheet, "upload", complete, now);
}

/** The side of the team in a game, for parsing an uploaded sheet. */
export function sheetGame(sql: Sql, gameId: string, teamId: string) {
  const game = gameOf(sql, gameId);
  if (!game || game.team_id !== teamId) return null;
  return {
    gameRef: game.game_ref,
    side: (game.home ? "home" : "away") as Side,
  };
}

/** Use league on a held `sheet` row: the whole sheet is applied as an automatic apply would, past the hold. */
export function takeLeagueSheet(
  core: Core,
  gameId: string | null,
  sheet: LeagueSheetRecord,
  complete: boolean,
  now: number,
) {
  const game = gameOf(core.storage.sql, gameId ?? undefined);
  if (!game) throw new InputError("Game not found.");
  applySheet(core, game, sheet, "league", complete, now, {}, true);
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
  const member = sql
    .exec(
      "SELECT 1 FROM team_players WHERE team_id = ? AND person_id = ?",
      teamId,
      personId,
    )
    .toArray().length;
  if (!member) throw new InputError("Choose a player.", "target");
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
 * Use Sheet or Keep Mine on a sheet-differs alert: Use Sheet marks a player the sheet says dressed as here and leaves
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
  return "here";
}
