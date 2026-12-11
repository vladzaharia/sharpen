// What the lineup model learns from: a team's finished games, who attended, the lineups that were published and the
// stored game sheets. Reads other modules' tables only; the hidden tables are store.ts's alone.
import { sheetRowOf } from "../league/sheet-key";
import type { GameEvidence, GoalCredit, PairGame, Role } from "./rating";

type Sql = Pick<SqlStorage, "exec">;

const DAY = 86400;

export type TeamEvidence = {
  /** One row per person per counted game, for the rating. */
  rows: GameEvidence[];
  /** One entry per game with a published lineup, for the pair scores. */
  games: PairGame[];
  /** The day of the team's latest finished game: ages count from here, never from a clock. */
  latestDay: number | undefined;
  /** Whom a stored row may name: the team's players and anyone seated in a game still to come. */
  members: Set<string>;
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
type StatRow = {
  game_id: string;
  league_team_ref: string;
  player_ref: string;
  person_id: string | null;
  goalie: number;
  goals: number | null;
  assists: number | null;
  pim: number | null;
};
type GoalRow = {
  game_id: string;
  league_team_ref: string;
  scorer_ref: string | null;
  assist1_ref: string | null;
  assist2_ref: string | null;
  strength: string;
};
type Seat = { unit: string; type: Role | "G"; personId: string };

const situation = (strength: string): GoalCredit["situation"] =>
  strength === "EN" ? "EN" : strength === "PP" ? "PP" : "EV";

/** A published slot name as a unit (a line or a pair) and the role it plays. */
function seatOf(slot: string): { unit: string; type: Role | "G" } | null {
  const line = /^L(\d+)[CW]/.exec(slot);
  if (line) return { unit: `L${line[1]}`, type: "F" };
  const pair = /^P(\d+)[LR]$/.exec(slot);
  if (pair) return { unit: `P${pair[1]}`, type: "D" };
  return /^G\d+$/.test(slot) ? { unit: slot, type: "G" } : null;
}

function seatsOf(json: string | null): Seat[] {
  if (!json) return [];
  const out: Seat[] = [];
  for (const entry of JSON.parse(json) as {
    slot: string;
    personId: string | null;
  }[]) {
    const seat = entry.personId ? seatOf(entry.slot) : null;
    if (entry.personId && seat) out.push({ ...seat, personId: entry.personId });
  }
  return out;
}

export function readEvidence(
  sql: Sql,
  teamId: string,
  excluded: ReadonlySet<string>,
): TeamEvidence {
  const games = sql
    .exec<GameRow>(
      "SELECT id, team_id, provider, league_ref, season_ref, game_ref, starts_at FROM games WHERE team_id = ? AND status IN ('final','forfeit') AND kind IN ('game','playoff') ORDER BY starts_at, id",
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
            "SELECT league_team_ref AS ref FROM team_league_links WHERE team_id = ? AND provider = ? AND league_ref = ? AND conflict IS NULL ORDER BY season_ref = ? DESC, confirmed_at DESC LIMIT 1",
            teamId,
            game.provider,
            game.league_ref,
            game.season_ref ?? "",
          )
          .toArray()[0]?.ref ?? null,
      );
    return oursByLeague.get(key) ?? null;
  };

  // One read of each table for the whole team, grouped by game here: a recompute costs the same few queries
  // however many games the team has played.
  const FINAL =
    "g.team_id = ? AND g.status IN ('final','forfeit') AND g.kind IN ('game','playoff')";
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
        `SELECT g.id AS game_id, s.league_team_ref, s.player_ref, s.person_id, s.goalie, s.goals, s.assists, s.pim
         FROM games g JOIN game_player_stats s ON ${sheetRowOf("s", "g")}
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
  const statusOf = new Map<string, Map<string, string | null>>();
  for (const row of sql
    .exec<{ game_id: string; person_id: string; status: string | null }>(
      `SELECT a.game_id, a.person_id, a.status FROM attendance a JOIN games g ON g.id = a.game_id WHERE ${FINAL}`,
      teamId,
    )
    .toArray()) {
    const marks = statusOf.get(row.game_id) ?? new Map();
    marks.set(row.person_id, row.status);
    statusOf.set(row.game_id, marks);
  }
  const publishedOf = new Map(
    sql
      .exec<{ game_id: string; published_slots: string | null }>(
        `SELECT r.game_id, r.published_slots FROM rosters r JOIN games g ON g.id = r.game_id WHERE ${FINAL}`,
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
    latestDay = Math.max(latestDay ?? day, day);
    const ours = ourSide(game);
    const stats = ours
      ? (statsOf.get(game.id) ?? []).filter((r) => r.league_team_ref === ours)
      : [];
    const goalRows = ours ? (goalsOf.get(game.id) ?? []) : [];
    const ourGoals = goalRows.filter((g) => g.league_team_ref === ours);
    const status = statusOf.get(game.id) ?? new Map<string, string | null>();
    const seats = seatsOf(publishedOf.get(game.id) ?? null);
    // A hand-made game's lines name their person; a league game's go through the player links.
    const named = new Map(
      stats.flatMap((r) => (r.person_id ? [[r.player_ref, r.person_id]] : [])),
    );
    const personOf = (ref: string | null) =>
      ref
        ? (named.get(ref) ??
          (game.provider && game.league_ref
            ? links.get(`${game.provider}\u0000${game.league_ref}\u0000${ref}`)
            : undefined))
        : undefined;
    const onSheet = new Set<string>();
    for (const stat of stats) {
      const person = personOf(stat.player_ref);
      if (person) onSheet.add(person);
    }
    // A marked player attended when here or late; an unmarked one when the sheet has them.
    const attended = (personId: string) => {
      if (excluded.has(personId)) return false;
      const mark = status.get(personId);
      return mark === undefined || mark === null
        ? onSheet.has(personId)
        : mark === "here" || mark === "late";
    };
    const seatOfPerson = new Map(seats.map((seat) => [seat.personId, seat]));

    for (const stat of stats) {
      const personId = personOf(stat.player_ref);
      if (!personId || stat.goalie === 1 || !attended(personId)) continue;
      const seat = seatOfPerson.get(personId);
      if (seat?.type === "G") continue;
      const role: Role =
        seat?.type ?? (firstChoice.get(personId) === "D" ? "D" : "F");
      const mates = seat
        ? seats
            .filter(
              (s) =>
                s.unit === seat.unit &&
                s.personId !== personId &&
                attended(s.personId),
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
        pim: stat.pim ?? 0,
        credits,
        goals: stat.goals ?? 0,
        assists: stat.assists ?? 0,
        mates,
      });
    }

    if (!seats.length) continue;
    const units = new Map<
      string,
      { type: Role; members: { personId: string; present: boolean }[] }
    >();
    for (const seat of seats) {
      if (seat.type === "G") continue;
      const unit = units.get(seat.unit) ?? { type: seat.type, members: [] };
      unit.members.push({
        personId: seat.personId,
        present: attended(seat.personId),
      });
      units.set(seat.unit, unit);
    }
    pairGames.push({
      gameId: game.id,
      day,
      units: [...units.values()],
      goals: ourGoals.map((goal) => ({
        emptyNet: goal.strength === "EN",
        credited: [
          ...new Set(
            [goal.scorer_ref, goal.assist1_ref, goal.assist2_ref]
              .map(personOf)
              .filter((id): id is string => !!id),
          ),
        ],
      })),
    });
  }

  const members = new Set(
    sql
      .exec<{ person_id: string }>(
        `SELECT person_id FROM team_players WHERE team_id = ?1
         UNION SELECT s.person_id FROM roster_slots s JOIN games g ON g.id = s.game_id
           WHERE g.team_id = ?1 AND g.status IN ('scheduled','postponed') AND s.person_id IS NOT NULL
         UNION SELECT a.person_id FROM availability a JOIN games g ON g.id = a.game_id
           WHERE g.team_id = ?1 AND g.status IN ('scheduled','postponed')`,
        teamId,
      )
      .toArray()
      .map((row) => row.person_id),
  );
  return { rows, games: pairGames, latestDay, members };
}
