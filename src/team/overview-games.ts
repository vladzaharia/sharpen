import { teamMemberIds } from "./card";
import { todayIn } from "./discipline";
import { openWarnings } from "./discipline-record";
import { failedGamePosts, readableTeams, type Who } from "./games";

type Sql = Pick<SqlStorage, "exec">;

/** Games the Overview draws from: enough for tonight across several teams and the next one after. */
const LIMIT = 40;

type Row = {
  id: string;
  team_id: string;
  starts_at: number;
  local_date: string;
  local_time: string;
  opponent: string;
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
export function overviewGames(sql: Sql, who: Who, now: number, zone: string) {
  const ids = readableTeams(sql, who);
  const teams = ids.length
    ? sql
        .exec<{ id: string; name: string; logo_emoji_id: string | null }>(
          `SELECT id, name, logo_emoji_id FROM teams WHERE archived_at IS NULL AND id IN (${ids.map(() => "?").join(",")}) ORDER BY name`,
          ...ids,
        )
        .toArray()
    : [];
  const rows = teams.length
    ? sql
        .exec<Row>(
          `SELECT id, team_id, starts_at, local_date, local_time, opponent, rink, locker_room, jersey, kind FROM games WHERE team_id IN (${teams.map(() => "?").join(",")}) AND archived_at IS NULL AND status = 'scheduled' AND ends_at >= ? ORDER BY starts_at, id LIMIT ?`,
          ...teams.map((team) => team.id),
          now,
          LIMIT,
        )
        .toArray()
    : [];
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
        `SELECT game_id, state FROM rosters WHERE game_id IN (${marks})`,
        ...gameIds,
      )
      .toArray())
      lineups.set(roster.game_id, roster.state);
  }
  const members = new Map(
    teams.map((team) => [team.id, teamMemberIds(sql, team.id)]),
  );
  return {
    today: todayIn(now, zone).toString(),
    teams: teams.map((team) => ({
      id: team.id,
      name: team.name,
      logo: team.logo_emoji_id,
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
        date: row.local_date,
        time: row.local_time,
        opponent: row.opponent,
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
        postFailed: failed.has(row.id),
      };
    }),
  };
}

/**
 * `/api/team/manager-overview`: what a manager's Overview draws, for the teams they read: the
 * same games and teams as `overviewGames`, and the count behind the "likely suspension" row.
 * The caller has already been checked as a manager; no sharpening data is read here.
 */
export function managerOverview(sql: Sql, who: Who, now: number, zone: string) {
  const view = overviewGames(sql, who, now, zone);
  return {
    ...view,
    likelySuspensions: openWarnings(sql, view.today),
  };
}
export type ManagerOverview = ReturnType<typeof managerOverview>;
