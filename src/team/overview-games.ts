import { counted, penaltyClass } from "../copy";
import { teamMemberIds } from "./card";
import { todayIn } from "./discipline";
import { openWarningPeople, teamRecord } from "./discipline-record";
import type { GamedayLinks } from "./gameday";
import { failedGamePosts, readableTeams, type Who } from "./games";
import { listSeats } from "./list-seats";
import { fixtureHome, opponentMark, teamMarks } from "./team-marks";

type Sql = Pick<SqlStorage, "exec">;

/** Games the Overview draws from: enough for tonight across several teams and the next one after. */
const LIMIT = 40;
/** How long a played game without a score is asked about. */
const ASKED_FOR = 14 * 86_400;
/** What the league brings is waited for a day before a person is asked. */
const LEAGUE_WAIT = 86_400;

/** The played games nobody gave a score, the newest first: a manager's to enter. */
const unscoredGames = (sql: Sql, teams: readonly string[], now: number) =>
  teams.length
    ? sql
        .exec<{
          id: string;
          team_id: string;
          opponent: string;
          starts_at: number;
        }>(
          `SELECT id, team_id, opponent, starts_at FROM games WHERE team_id IN (SELECT value FROM json_each(?)) AND archived_at IS NULL AND status = 'scheduled' AND kind <> 'practice' AND goals_for IS NULL AND ends_at < ? AND ends_at < ? - CASE WHEN source = 'league' THEN ? ELSE 0 END AND ends_at >= ? ORDER BY starts_at DESC, id LIMIT ?`,
          JSON.stringify(teams),
          now,
          now,
          LEAGUE_WAIT,
          now - ASKED_FOR,
          LIMIT,
        )
        .toArray()
        .map((row) => ({
          id: row.id,
          teamId: row.team_id,
          opponent: row.opponent,
          startsAt: row.starts_at,
        }))
    : [];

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

/** The open suspension warnings, one a player and team: a manager's to decide. */
function likelySuspensions(sql: Sql, teams: Set<string>, today: string) {
  const open = new Map(
    openWarningPeople(sql, today).map((row) => [row.id, row.team_id]),
  );
  const { rows, warnings } = teamRecord(sql, today, (event) =>
    teams.has(event.team_id),
  );
  const names = new Map(rows.map((row) => [row.personId, row.name]));
  return warnings.flatMap((warning) => {
    const teamId = open.get(warning.id);
    if (!teamId) return [];
    const [first, ...more] = warning.penalties;
    return {
      id: warning.id,
      personId: warning.personId,
      teamId,
      name: names.get(warning.personId) ?? "",
      offence:
        first && !more.length
          ? first.infraction || penaltyClass(first.class)
          : counted(warning.penalties.length, "penalty", "penalties"),
      date: warning.localDate,
    };
  });
}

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
  /** Whether a team's games have somewhere to go. */
  hasChannel: (teamId: string) => boolean = () => true,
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
          `SELECT id, name, logo_emoji_id, label_color FROM teams WHERE archived_at IS NULL AND id IN (SELECT value FROM json_each(?)) ORDER BY name`,
          JSON.stringify(ids),
        )
        .toArray()
    : [];
  const rows = teams.length
    ? sql
        .exec<Row>(
          `SELECT id, team_id, starts_at, ends_at, home, local_date, local_time, opponent, opponent_team_id, provider, league_ref, season_ref, opponent_ref, rink, locker_room, jersey, kind FROM games WHERE team_id IN (SELECT value FROM json_each(?)) AND archived_at IS NULL AND status = 'scheduled' AND ends_at >= ? ORDER BY starts_at, id LIMIT ?`,
          JSON.stringify(teams.map((team) => team.id)),
          now,
          LIMIT,
        )
        .toArray()
    : [];
  const opponents = teamMarks(
    sql,
    rows.map((row) => row.opponent_team_id),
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
  const today = todayIn(now, zone).toString();
  return {
    today,
    likely: who.access.manager
      ? likelySuspensions(sql, new Set(teams.map((team) => team.id)), today)
      : [],
    teams: teams.map((team) => ({
      id: team.id,
      name: team.name,
      logo: team.logo_emoji_id,
      color: team.label_color,
      noChannel:
        who.access.manager &&
        rows.some((row) => row.team_id === team.id) &&
        !hasChannel(team.id),
    })),
    unscored: who.access.manager
      ? unscoredGames(
          sql,
          teams.map((team) => team.id),
          now,
        )
      : [],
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
        seats: seats.get(row.id),
        postFailed: failed.has(row.id),
      };
    }),
  };
}
