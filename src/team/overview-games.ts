import { teamMemberIds } from "./card";
import { todayIn } from "./discipline";
import type { GamedayLinks } from "./gameday";
import { failedGamePosts, readableTeams, type Who } from "./games";
import { lacksGoalie, listSeats } from "./list-seats";
import { fixtureHome, opponentMark, teamMarks } from "./team-marks";

type Sql = Pick<SqlStorage, "exec">;

/** Games the Overview draws from: enough for tonight across several teams and the next one after. */
const LIMIT = 40;

/** How far back "Last week" reads. */
const PAST = 7 * 86400;

type Result = {
  id: string;
  team_id: string;
  starts_at: number;
  opponent: string;
  opponent_team_id: string | null;
  goals_for: number | null;
  goals_against: number | null;
  decided_in: "REG" | "OT" | "SO" | null;
  kind: string;
};

type Row = {
  id: string;
  team_id: string;
  starts_at: number;
  ends_at: number;
  home: number | null;
  local_date: string;
  local_time: string;
  opponent: string;
  opponent_team_id: string | null;
  rink: string;
  locker_room: string;
  jersey: "dark" | "light" | null;
  kind: string;
};

/**
 * `/api/team/overview-games`: the upcoming games of every team the caller reads, with who is in,
 * whether the lineup is out and whether a post failed. The Overview picks tonight or the next
 * game from it, so it follows the date without a second read.
 */
export function overviewGames(
  sql: Sql,
  who: Who,
  now: number,
  zone: string,
  links?: GamedayLinks,
) {
  const ids = readableTeams(sql, who);
  const teams = ids.length
    ? sql
        .exec<{
          id: string;
          name: string;
          logo_emoji_id: string | null;
          label_color: string;
        }>(
          `SELECT id, name, logo_emoji_id, label_color FROM teams WHERE archived_at IS NULL AND id IN (${ids.map(() => "?").join(",")}) ORDER BY name`,
          ...ids,
        )
        .toArray()
    : [];
  const rows = teams.length
    ? sql
        .exec<Row>(
          `SELECT id, team_id, starts_at, ends_at, home, local_date, local_time, opponent, opponent_team_id, provider, league_ref, season_ref, opponent_ref, rink, locker_room, jersey, kind FROM games WHERE team_id IN (${teams.map(() => "?").join(",")}) AND archived_at IS NULL AND status = 'scheduled' AND ends_at >= ? ORDER BY starts_at, id LIMIT ?`,
          ...teams.map((team) => team.id),
          now,
          LIMIT,
        )
        .toArray()
    : [];
  // Played in the last seven days, newest first. A game with no score yet is among them.
  const past = teams.length
    ? sql
        .exec<Result>(
          `SELECT id, team_id, starts_at, opponent, opponent_team_id, provider, league_ref, season_ref, opponent_ref, goals_for, goals_against, decided_in, kind FROM games WHERE team_id IN (${teams.map(() => "?").join(",")}) AND archived_at IS NULL AND status IN ('scheduled', 'final', 'forfeit') AND kind != 'practice' AND ends_at < ? AND ends_at >= ? ORDER BY starts_at DESC, id LIMIT ?`,
          ...teams.map((team) => team.id),
          now,
          now - PAST,
          LIMIT,
        )
        .toArray()
    : [];
  const opponents = teamMarks(
    sql,
    [...rows, ...past].map((row) => row.opponent_team_id),
  );
  const failed = new Set(
    rows.length ? failedGamePosts(sql).map((row) => row.id) : [],
  );
  // One read each for every game's answers and lineup state, in the same Durable Object turn.
  const marks = rows.map(() => "?").join(",");
  const gameIds = rows.map((row) => row.id);
  const answers = new Map<string, { person_id: string; status: string }[]>();
  const lineups = new Map<string, "draft" | "published">();
  if (rows.length) {
    for (const answer of sql
      .exec<{ game_id: string; person_id: string; status: string }>(
        `SELECT game_id, person_id, status FROM availability WHERE game_id IN (${marks}) AND reconfirm = 0`,
        ...gameIds,
      )
      .toArray())
      answers.set(answer.game_id, [
        ...(answers.get(answer.game_id) ?? []),
        answer,
      ]);
    for (const roster of sql
      .exec<{ game_id: string; state: "draft" | "published" }>(
        `SELECT game_id, state FROM rosters WHERE paused = 0 AND game_id IN (${marks})`,
        ...gameIds,
      )
      .toArray())
      lineups.set(roster.game_id, roster.state);
  }
  const seats = listSeats(sql, rows);
  const members = new Map(
    teams.map((team) => [team.id, teamMemberIds(sql, team.id)]),
  );
  return {
    today: todayIn(now, zone).toString(),
    teams: teams.map((team) => ({
      id: team.id,
      name: team.name,
      logo: team.logo_emoji_id,
      color: team.label_color,
    })),
    last: past.map((row) => ({
      id: row.id,
      teamId: row.team_id,
      startsAt: row.starts_at,
      opponent: row.opponent,
      ...opponentMark(row, opponents, links?.opponentLogo),
      goalsFor: row.goals_for,
      goalsAgainst: row.goals_against,
      decidedIn: row.decided_in,
    })),
    games: rows.map((row) => {
      const given = answers.get(row.id) ?? [];
      const answered = new Set(given.map((answer) => answer.person_id));
      const count = (status: string) =>
        given.filter((answer) => answer.status === status).length;
      return {
        id: row.id,
        teamId: row.team_id,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        home: fixtureHome(row),
        date: row.local_date,
        time: row.local_time,
        opponent: row.opponent,
        ...opponentMark(row, opponents, links?.opponentLogo),
        rink: row.rink,
        lockerRoom: row.locker_room,
        jersey: row.jersey,
        kind: row.kind,
        counts: {
          in: count("in"),
          maybe: count("maybe"),
          out: count("out"),
          noReply: (members.get(row.team_id) ?? []).filter(
            (id) => !answered.has(id),
          ).length,
        },
        lineup: lineups.get(row.id) ?? null,
        noGoalie: lacksGoalie(seats.get(row.id)),
        postFailed: failed.has(row.id),
      };
    }),
  };
}
