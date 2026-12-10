import { answersFor } from "./availability";
import { teamMemberIds } from "./card";
import { todayIn } from "./discipline";
import { readableTeams, type Who } from "./games";
import { readRoster } from "./roster";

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
    rows.length
      ? sql
          .exec<{ id: string }>(
            "SELECT DISTINCT substr(id, 6, 36) AS id FROM posts WHERE module = 'team' AND id LIKE 'game:%' AND message_id IS NULL AND active = 1 AND attempts > 0",
          )
          .toArray()
          .map((row) => row.id)
      : [],
  );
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
      const answers = answersFor(sql, row.id);
      const answered = new Set(answers.map((answer) => answer.person_id));
      const count = (status: string) =>
        answers.filter((answer) => answer.status === status).length;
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
        lineup: readRoster(sql, row.id)?.state ?? null,
        postFailed: failed.has(row.id),
      };
    }),
  };
}
