import { visibleDivisionPlayer } from "../league/division-rows";
// What the lineup model learns from: a team's finished games, who attended, the lineups that were published and the
// stored game sheets. Reads other modules' tables only; the hidden tables are store.ts's alone.
import { sheetRowOf } from "../league/sheet-key";
import { leagueSource } from "../league/source";
import { isSkaterSlot, slotLine } from "../lineup-slots";
import { borrowWeight, carriedGame, type PooledLine, priorOf } from "./prior";
import {
  BORROW_MAX_STEPS,
  BORROW_W_FULL,
  GAP_CAP,
  type GameEvidence,
  type GoalCredit,
  type PairGame,
  type Prior,
  type Role,
} from "./rating";

type Sql = Pick<SqlStorage, "exec">;

const DAY = 86400;

// The training walk and the draft projection must agree on who actually
// played. A resolved dispute retains its original disagreement label.
export const finishedGame = `g.status='final' AND g.kind IN ('game','playoff')
  AND g.archived_at IS NULL AND g.ends_at>g.starts_at
  AND NOT EXISTS (SELECT 1 FROM league_review m WHERE m.kind='sheet' AND m.subject=g.id AND m.decision IS NULL)`;
export const attendanceAgrees = `(a.status IS NULL OR a.status IN ('here','late'))
  AND (a.disagreement IS NULL OR a.resolved_at IS NOT NULL)`;
// A dated chart is skater-only scrimmage evidence even after a schedule
// correction or merge. A manual report has no chart.
export const filmDateAgrees = `(coalesce(json_extract(f.report,'$.url'),'')='' OR
  (g.kind='scrimmage' AND json_extract(f.report,'$.role')='skater'
    AND json_extract(f.report,'$.url')='https://skyblue-hockey.pages.dev/'||g.local_date||'/'||json_extract(f.report,'$.number')||'/'))`;
export const linkedStats = `JOIN game_player_stats s ON ${sheetRowOf("s", "g")}
  LEFT JOIN player_league_links p ON p.provider=g.provider AND p.league_ref=g.league_ref
    AND p.player_ref=s.player_ref
  JOIN people who ON who.id=coalesce(s.person_id,p.person_id) AND who.merged_into IS NULL
    AND p.conflict IS NULL AND (p.person_id IS NULL OR s.person_id IS NULL OR p.person_id=s.person_id)`;

type Totals = {
  goals: number | null;
  assists: number | null;
  pim: number | null;
};
export function completeTotals<T extends Totals>(
  row: T,
): row is T & { goals: number; assists: number; pim: number } {
  return [row.goals, row.assists, row.pim].every(
    (n) => n !== null && Number.isSafeInteger(n) && n >= 0,
  );
}

export type TeamEvidence = {
  /** One row per person per counted game, for the rating. */
  rows: GameEvidence[];
  /** One entry per game with a published lineup, for the pair scores. */
  games: PairGame[];
  /** The latest day with usable evidence. An empty sheet cannot age other ratings. */
  latestDay: number | undefined;
  /** Whom a stored row may name: the team's players and anyone seated in a game still to come. */
  members: Set<string>;
  /** Each person's first-ranked position, for the role a record carried from another team joins. */
  firstChoice: ReadonlyMap<string, string>;
  /** Each linked person by `provider NUL league NUL player`, as read once for the games. */
  links: ReadonlyMap<string, string>;
};

type GameRow = {
  id: string;
  team_id: string;
  provider: string | null;
  league_ref: string | null;
  season_ref: string | null;
  game_ref: string | null;
  starts_at: number;
};
type StatRow = Totals & {
  game_id: string;
  league_team_ref: string;
  player_ref: string;
  person_id: string;
  goalie: number;
};
type GoalRow = {
  game_id: string;
  league_team_ref: string;
  scorer_ref: string | null;
  assist1_ref: string | null;
  assist2_ref: string | null;
  strength: string;
};
type Seat = { unit: string; type: Role | "G" | "out" | null; personId: string };

const situation = (strength: string): GoalCredit["situation"] =>
  strength === "EN" ? "EN" : strength === "PP" ? "PP" : "EV";

/** A published slot name as a unit (a line or a pair) and the role it plays. */
export function seatOf(slot: string): Omit<Seat, "personId"> {
  // A numbered line tells us who played together, without suggesting a role.
  if (isSkaterSlot(slot) && /^L[1-4]S/.test(slot))
    return { unit: `L${slotLine(slot)}`, type: null };
  const line = /^L([1-4])(?:C|W[12])$/.exec(slot);
  if (line) return { unit: `L${line[1]}`, type: "F" };
  const pair = /^P([1-3])[LR]$/.exec(slot);
  if (pair) return { unit: `P${pair[1]}`, type: "D" };
  return /^G[1-9]\d*$/.test(slot)
    ? { unit: slot, type: "G" }
    : { unit: slot, type: "out" };
}

function seatsOf(json: string | null): Seat[] {
  if (!json) return [];
  const out: Seat[] = [];
  const entries = JSON.parse(json);
  if (!Array.isArray(entries)) return [];
  for (const entry of entries) {
    if (typeof entry?.personId === "string" && entry.personId)
      out.push({ ...seatOf(entry.slot), personId: entry.personId });
  }
  return out;
}

function repeated(ids: string[]) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  return duplicates;
}

export function readEvidence(
  sql: Sql,
  teamId: string,
  excluded: ReadonlySet<string>,
): TeamEvidence {
  const FINAL = `g.team_id=? AND ${finishedGame}`;
  const games = sql
    .exec<GameRow>(
      `SELECT id, team_id, provider, league_ref, season_ref, game_ref, starts_at FROM games g WHERE ${FINAL} ORDER BY starts_at, id`,
      teamId,
    )
    .toArray();
  const links = new Map<string, string>();
  for (const link of sql
    .exec<{
      person_id: string;
      provider: string;
      league_ref: string;
      player_ref: string;
    }>(
      "SELECT person_id, provider, league_ref, player_ref FROM player_league_links WHERE conflict IS NULL",
    )
    .toArray()) {
    links.set(
      `${link.provider}\u0000${link.league_ref}\u0000${link.player_ref}`,
      link.person_id,
    );
  }
  const firstChoice = new Map(
    sql
      .exec<{ person_id: string; position: string }>(
        "SELECT person_id, position FROM position_ranks WHERE rank = 1",
      )
      .toArray()
      .map((row) => [row.person_id, row.position]),
  );
  const oursByLeague = new Map<string, string | null>();
  const ourSide = (game: GameRow) => {
    if (!game.provider) return game.team_id;
    if (!game.league_ref || !game.game_ref) return null;
    const key = `${game.provider}\u0000${game.league_ref}\u0000${game.season_ref ?? ""}`;
    if (!oursByLeague.has(key))
      oursByLeague.set(
        key,
        sql
          .exec<{ ref: string }>(
            `SELECT min(league_team_ref) AS ref FROM team_league_links
             WHERE team_id=? AND provider=? AND league_ref=? AND conflict IS NULL AND (?4 IS NULL OR season_ref=?4)
             HAVING count(DISTINCT league_team_ref)=1`,
            teamId,
            game.provider,
            game.league_ref,
            game.season_ref,
          )
          .toArray()[0]?.ref ?? null,
      );
    return oursByLeague.get(key) ?? null;
  };

  // One read of each table for the whole team, grouped by game here: a recompute costs the same few queries
  // however many games the team has played.
  const byGame = <T extends { game_id: string }>(found: T[]) => {
    const grouped = new Map<string, T[]>();
    for (const row of found) {
      const list = grouped.get(row.game_id);
      if (list) list.push(row);
      else grouped.set(row.game_id, [row]);
    }
    return grouped;
  };
  const statsOf = byGame(
    sql
      .exec<StatRow>(
        `SELECT g.id AS game_id, s.league_team_ref, s.player_ref, who.id person_id, s.goalie, s.goals, s.assists, s.pim
         FROM games g ${linkedStats}
         WHERE ${FINAL}
           AND (s.league_team_ref IN (SELECT l.league_team_ref FROM team_league_links l WHERE l.team_id = g.team_id AND l.provider = g.provider AND l.league_ref = g.league_ref AND l.conflict IS NULL)
             OR (g.provider IS NULL AND s.league_team_ref = g.team_id))
         ORDER BY g.id, s.player_ref`,
        teamId,
      )
      .toArray(),
  );
  const goalsOf = byGame(
    sql
      .exec<GoalRow>(
        `SELECT g.id AS game_id, c.league_team_ref, c.scorer_ref, c.assist1_ref, c.assist2_ref, c.strength
         FROM games g JOIN game_goals c ON ${sheetRowOf("c", "g")}
         WHERE ${FINAL}
         ORDER BY g.id, c.seq`,
        teamId,
      )
      .toArray(),
  );
  const absent = new Map<string, Set<string>>();
  for (const row of sql
    .exec<{ game_id: string; person_id: string }>(
      `SELECT a.game_id,a.person_id FROM attendance a JOIN games g ON g.id=a.game_id
       WHERE ${FINAL} AND NOT (${attendanceAgrees})`,
      teamId,
    )
    .toArray()) {
    const players = absent.get(row.game_id) ?? new Set<string>();
    players.add(row.person_id);
    absent.set(row.game_id, players);
  }
  const publishedOf = new Map(
    sql
      .exec<{ game_id: string; published_slots: string | null }>(
        `SELECT r.game_id, r.published_slots FROM rosters r JOIN games g ON g.id = r.game_id WHERE ${FINAL} AND r.state='published' AND json_valid(r.published_slots)`,
        teamId,
      )
      .toArray()
      .map((row) => [row.game_id, row.published_slots]),
  );

  const rows: GameEvidence[] = [];
  const pairGames: PairGame[] = [];
  let latestDay: number | undefined;
  for (const game of games) {
    const day = Math.floor(game.starts_at / DAY);
    const ours = ourSide(game);
    const stats = ours
      ? (statsOf.get(game.id) ?? []).filter((r) => r.league_team_ref === ours)
      : [];
    const goalRows = ours ? (goalsOf.get(game.id) ?? []) : [];
    const ourGoals = goalRows.filter((g) => g.league_team_ref === ours);
    const missing = absent.get(game.id);
    const seats = seatsOf(publishedOf.get(game.id) ?? null);
    // A second sheet identity or published assignment is ambiguous even if
    // one of the two looks like a skater. Never use a goalie as a linemate.
    const duplicates = repeated(stats.map((s) => s.person_id));
    const assignedTwice = repeated(seats.map((s) => s.personId));
    const seatOfPerson = new Map(seats.map((seat) => [seat.personId, seat]));
    const eligible = stats
      .filter((stat) => {
        const id = stat.person_id;
        const role = seatOfPerson.get(id)?.type;
        return (
          !excluded.has(id) &&
          !duplicates.has(id) &&
          !assignedTwice.has(id) &&
          stat.goalie === 0 &&
          !missing?.has(id) &&
          role !== "G" &&
          role !== "out"
        );
      })
      .filter(completeTotals);
    if (!eligible.length) continue;
    latestDay = Math.max(latestDay ?? day, day);
    const attended = new Set(eligible.map((s) => s.person_id));

    for (const stat of eligible) {
      const personId = stat.person_id;
      const seat = seatOfPerson.get(personId);
      if (seat?.type === "G" || seat?.type === "out") continue;
      const role: Role =
        seat?.type ?? (firstChoice.get(personId) === "D" ? "D" : "F");
      const mates = seat
        ? seats
            .filter(
              (s) =>
                s.unit === seat.unit &&
                s.personId !== personId &&
                attended.has(s.personId),
            )
            .map((s) => s.personId)
        : [];
      const credits: GoalCredit[] | null = goalRows.length
        ? ourGoals.flatMap((goal) => [
            ...(goal.scorer_ref === stat.player_ref
              ? [{ situation: situation(goal.strength), as: "G" as const }]
              : []),
            ...(goal.assist1_ref === stat.player_ref
              ? [{ situation: situation(goal.strength), as: "A1" as const }]
              : []),
            ...(goal.assist2_ref === stat.player_ref
              ? [{ situation: situation(goal.strength), as: "A2" as const }]
              : []),
          ])
        : null;
      rows.push({
        gameId: game.id,
        personId,
        role,
        day,
        pim: stat.pim,
        // Detail and totals can arrive in separate sheet updates. Until
        // they reconcile, use the complete totals for this player.
        credits:
          credits &&
          credits.filter((c) => c.as === "G").length === stat.goals &&
          credits.length === stat.goals + stat.assists
            ? credits
            : null,
        goals: stat.goals,
        assists: stat.assists,
        mates,
      });
    }

    if (!seats.length) continue;
    const units = new Map<
      string,
      { type: Role; members: { personId: string; present: boolean }[] }
    >();
    for (const seat of seats) {
      if (seat.type !== "F" && seat.type !== "D") continue;
      const unit = units.get(seat.unit) ?? { type: seat.type, members: [] };
      unit.members.push({
        personId: seat.personId,
        present: attended.has(seat.personId),
      });
      units.set(seat.unit, unit);
    }
    if (!units.size) continue;
    pairGames.push({
      gameId: game.id,
      day,
      units: [...units.values()],
      // Shared official credits do not measure a pair's chance share.
      goals: [],
    });
  }

  const members = new Set(
    sql
      .exec<{ person_id: string }>(
        `SELECT person_id FROM team_players WHERE team_id = ?1
         UNION SELECT s.person_id FROM active_roster_slots s JOIN games g ON g.id = s.game_id
           WHERE g.team_id = ?1 AND g.status IN ('scheduled','postponed') AND s.person_id IS NOT NULL
         UNION SELECT a.person_id FROM availability a JOIN games g ON g.id = a.game_id
           WHERE g.team_id = ?1 AND g.status IN ('scheduled','postponed')`,
        teamId,
      )
      .toArray()
      .map((row) => row.person_id),
  );
  return { rows, games: pairGames, latestDay, members, firstChoice, links };
}

type DivisionLine = {
  leagueTeamRef: string;
  playerRef: string;
  games: number;
  goals: number;
  assists: number;
  pim: number;
};

/**
 * The stored skater lines of one division, leaving out anyone who asked to be forgotten. The same rows `divisionSkaters` reads, in the same order; league/division.ts cannot
 * be imported from here without a cycle through the stores.
 */
function divisionLines(
  sql: Sql,
  link: { provider: string; league_ref: string; season_ref: string },
  division: string,
): DivisionLine[] {
  return sql
    .exec<DivisionLine>(
      `SELECT league_team_ref AS leagueTeamRef, player_ref AS playerRef, games, goals, assists, pim FROM division_skaters
       WHERE provider = ? AND league_ref = ? AND season_ref = ? AND division_ref = ?
         AND ${visibleDivisionPlayer("division_skaters")}
       ORDER BY league_team_ref, player_ref`,
      link.provider,
      link.league_ref,
      link.season_ref,
      division,
    )
    .toArray();
}

/**
 * What the division's stored records add to this team's rating, from stored rows alone: the team's own division, then the
 * neighbours the source names that were read. Neighbours are pooled into the average one step at a time while the one
 * before is thin; their records of our own people carry whether or not they were pooled. Our own team's rows are left
 * out of the average, since our games already count through our own evidence, but they count toward how thin
 * a division is. One query for the team's links, then at most five per linked season (its division, the reads, and up to
 * three divisions' lines), and none past the first when the source has no division read or nothing is stored: the
 * prior is then NO_PRIOR.
 */
export function readDivisionPrior(
  sql: Sql,
  teamId: string,
  excluded: ReadonlySet<string>,
  members: ReadonlySet<string>,
  firstChoice: ReadonlyMap<string, string>,
  people: ReadonlyMap<string, string>,
): Prior {
  const links = sql
    .exec<{
      provider: string;
      league_ref: string;
      season_ref: string;
      league_team_ref: string;
    }>(
      "SELECT provider, league_ref, season_ref, league_team_ref FROM team_league_links WHERE team_id = ? AND conflict IS NULL ORDER BY provider, league_ref, season_ref",
      teamId,
    )
    .toArray();
  const lines: PooledLine[] = [];
  const found: {
    provider: string;
    leagueRef: string;
    ours: ReadonlySet<string>;
    steps: number;
    gap: number | null;
    skaters: DivisionLine[];
  }[] = [];
  for (const link of links) {
    const source = leagueSource(link.provider);
    if (!source?.divisionStats) continue;
    const own = sql
      .exec<{ division: string }>(
        "SELECT division FROM league_teams WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ?",
        link.provider,
        link.league_ref,
        link.season_ref,
        link.league_team_ref,
      )
      .toArray()[0]?.division;
    if (!own) continue;
    const read = new Set(
      sql
        .exec<{ division_ref: string }>(
          "SELECT division_ref FROM division_reads WHERE provider = ? AND league_ref = ? AND season_ref = ?",
          link.provider,
          link.league_ref,
          link.season_ref,
        )
        .toArray()
        .map((row) => row.division_ref),
    );
    const near = [...new Set(source.divisionNeighbours?.(own) ?? [])].filter(
      (division) => division !== own && read.has(division),
    );
    const ownRank = source.divisionRank?.(own);
    const ours = new Set(
      links
        .filter(
          (l) =>
            l.provider === link.provider &&
            l.league_ref === link.league_ref &&
            l.season_ref === link.season_ref,
        )
        .map((l) => l.league_team_ref),
    );
    let pooled = 0;
    let thin = true;
    for (const [steps, division] of [own, ...near].entries()) {
      if (steps > BORROW_MAX_STEPS) break;
      const skaters = divisionLines(sql, link, division);
      const lambda = steps === 0 ? 1 : borrowWeight(steps, pooled);
      const rank = source.divisionRank?.(division);
      let before = 0;
      for (const skater of skaters) {
        if (skater.games <= 0) continue;
        before += skater.games;
        if (thin && !ours.has(skater.leagueTeamRef))
          lines.push({ ...skater, lambda });
      }
      if (thin) pooled += before;
      // The division before the next holds enough skater-games to rate from alone: the next is read for carry only.
      if (before >= BORROW_W_FULL) thin = false;
      found.push({
        provider: link.provider,
        leagueRef: link.league_ref,
        ours,
        steps,
        gap:
          steps === 0
            ? 0
            : ownRank === undefined ||
                rank === undefined ||
                !Number.isFinite(ownRank - rank)
              ? null
              : Math.max(-GAP_CAP, Math.min(GAP_CAP, ownRank - rank)),
        skaters,
      });
    }
  }
  if (!found.length) return priorOf([]);

  // Records of our own people under a team we do not link.
  const best = new Map<string, Prior["carried"][number]>();
  for (const part of found) {
    if (part.gap === null) continue;
    for (const skater of part.skaters) {
      if (skater.games <= 0 || part.ours.has(skater.leagueTeamRef)) continue;
      const personId = people.get(
        `${part.provider}\u0000${part.leagueRef}\u0000${skater.playerRef}`,
      );
      if (!personId || excluded.has(personId) || !members.has(personId))
        continue;
      const game = carriedGame(skater, part.steps, part.gap);
      if (game.w > (best.get(personId)?.w ?? 0))
        best.set(personId, {
          personId,
          role: firstChoice.get(personId) === "D" ? "D" : "F",
          ...game,
        });
    }
  }
  return priorOf(
    lines,
    [...best.values()].sort((a, b) =>
      a.personId < b.personId ? -1 : a.personId > b.personId ? 1 : 0,
    ),
  );
}
