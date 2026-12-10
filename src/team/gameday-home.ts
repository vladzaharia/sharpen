import { answersFor, noReply } from "./availability";
import { teamMemberIds } from "./card";
import { suspensionShownTo } from "./discipline";
import {
  CALLED_OFF_LIMIT,
  dayOf,
  type GamedayCaller,
  type GamedayLinks,
  type GamedaySnapshot,
  gamedaySnapshot,
  gamedayTeam,
  gamedayTeams,
  teamAlertViews,
  teamRef,
  WRAP_UP_OPEN,
} from "./gameday";
import { nudgeReach } from "./nudges";
import {
  type PlayerKind,
  type Position,
  playerKind,
  rankedPositions,
  skaterPositions,
} from "./positions";
import { effectiveRank, type Rank, type RankRoles } from "./ranks";
import { restorable } from "./restorable";
import { readRoster, slotKind } from "./roster";
import { gameSettings } from "./settings";

type Sql = Pick<SqlStorage, "exec">;

/** Upcoming and played games Home lists; the rest is one scroll away on the dashboard. */
const UPCOMING_LIMIT = 10;
const PLAYED_LIMIT = 5;

/**
 * Game Day Home and Players (GD1a). Both are reads of one team the caller names, opened through
 * `gamedayTeam` (the one access check of Game Day) and never through a rank test of their own.
 *
 * The readers of other packages (duties, subs, a player's phone) go in their own block, after
 * these two, and open their team through `gamedayTeam` the same way.
 */

type PersonRef = { id: string; name: string; number: string };

/** The standing of one game: the numbers a Captain looks at before deciding whether to nudge. */
export type GameStanding = {
  /** Players who answered In. */
  in: number;
  /** Team members with no answer. */
  noReply: number;
  /** The lineup: none yet, a draft, or published. */
  lineup: "draft" | "published" | null;
  /** A goalie is in the lineup, or answered In when there is no lineup. */
  hasGoalie: boolean;
  /** Who a nudge would reach now: the same people the Nudge button messages. */
  nudge: { count: number; people: PersonRef[] };
};

/** The few facts of a game Home draws a row from. */
export type GameLine = {
  id: string;
  startsAt: number;
  endsAt: number;
  date: string;
  time: string;
  minutes: number;
  kind: string;
  status: string;
  opponent: string;
  opponentLogo: string | null;
  rink: string;
};

export type GamedayHome = {
  /** Today's date in the server's time zone. */
  date: string;
  team: { id: string; name: string; logo: string | null; minDressed: number };
  /** Every team the caller may open, to draw the team switch. */
  teams: { id: string; name: string; logo: string | null }[];
  /** The game today: the next one, else the last one that ended today; null on a day without one. */
  today: (GamedaySnapshot & { standing: GameStanding }) | null;
  upcoming: (GameLine & { standing: GameStanding })[];
  calledOff: (GameLine & { restorable: boolean })[];
  played: (GameLine & {
    result: GamedaySnapshot["result"];
    /** Roll call not confirmed or no MVP yet. */
    wrapUp: boolean;
  })[];
  /** Everyone on the team. */
  players: number;
  /** Open alerts of the team: the rows Discord's alerts are made from. */
  attention: ReturnType<typeof teamAlertViews>;
};

type GameRow = Record<string, SqlStorageValue> & {
  id: string;
  starts_at: number;
  ends_at: number;
  status: string;
  source: string;
  edited: string;
  kind: string;
  opponent: string;
  local_time: string;
  rink: string;
};

const people = (sql: Sql, ids: string[]): PersonRef[] =>
  ids
    .map((id) => {
      const row = sql
        .exec<{ name: string; number: string }>(
          "SELECT name, number FROM people WHERE id = ?",
          id,
        )
        .toArray()[0];
      return row && { id, name: row.name || "Player", number: row.number };
    })
    .filter((person) => person !== undefined)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

function line(row: GameRow, zone: string, links?: GamedayLinks): GameLine {
  return {
    id: row.id,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    date: dayOf(row.starts_at, zone),
    time: row.local_time,
    minutes: Math.round((row.ends_at - row.starts_at) / 60),
    kind: row.kind,
    status: row.status,
    opponent: row.opponent,
    opponentLogo: links?.opponentLogo(row) ?? null,
    rink: row.rink,
  };
}

function standing(
  sql: Sql,
  gameId: string,
  teamId: string,
  now: number,
): GameStanding {
  const answers = answersFor(sql, gameId);
  const roster = readRoster(sql, gameId);
  const reach = nudgeReach(sql, gameId, now);
  return {
    in: answers.filter((row) => row.status === "in").length,
    noReply: noReply(sql, gameId, teamMemberIds(sql, teamId)).length,
    lineup: roster?.state ?? null,
    hasGoalie: roster
      ? roster.slots.some((s) => slotKind(s.slot) === "goal" && s.personId)
      : answers.some(
          (row) =>
            row.status === "in" &&
            playerKind(sql, row.person_id, teamId) === "goalie",
        ),
    nudge: { count: reach.length, people: people(sql, reach) },
  };
}

/**
 * `GET /api/gameday/home`: one team's Home. "Today" is the date in the server's time zone, so a
 * 23-hour or 25-hour day at a clock change is still one day.
 */
export function gamedayHome(
  sql: Sql,
  caller: Pick<GamedayCaller, "rank" | "manager">,
  teamId: unknown,
  now: number,
  zone: string,
  links?: GamedayLinks,
): GamedayHome {
  const id = gamedayTeam(sql, caller, teamId, "read");
  const rows = sql
    .exec<GameRow>(
      `SELECT g.* FROM games g WHERE g.team_id = ? AND g.archived_at IS NULL ORDER BY g.starts_at, g.id`,
      id,
    )
    .toArray();
  const live = rows.filter(
    (row) => !["cancelled", "postponed"].includes(row.status),
  );
  const todays = live.filter(
    (row) => dayOf(row.starts_at, zone) === dayOf(now, zone),
  );
  const todayRow = todays.find((row) => row.ends_at > now) ?? todays.at(-1);
  const today = todayRow
    ? {
        ...gamedaySnapshot(sql, todayRow.id, zone, now, links),
        standing: standing(sql, todayRow.id, id, now),
      }
    : null;
  const others = live.filter((row) => row.id !== todayRow?.id);
  const wrapUp = new Set(
    sql
      .exec<{ id: string }>(
        `SELECT g.id FROM games g WHERE g.team_id = ? AND ${WRAP_UP_OPEN}`,
        id,
      )
      .toArray()
      .map((row) => row.id),
  );
  return {
    date: dayOf(now, zone),
    team: {
      ...teamRef(sql, id),
      minDressed: gameSettings(sql, id).min_dressed,
    },
    teams: gamedayTeams(sql, caller, "read").map((team) => teamRef(sql, team)),
    today,
    upcoming: others
      .filter((row) => row.starts_at > now)
      .slice(0, UPCOMING_LIMIT)
      .map((row) => ({
        ...line(row, zone, links),
        standing: standing(sql, row.id, id, now),
      })),
    calledOff: rows
      .filter(
        (row) =>
          ["cancelled", "postponed"].includes(row.status) &&
          row.starts_at > now,
      )
      .slice(0, CALLED_OFF_LIMIT)
      .map((row) => ({
        ...line(row, zone, links),
        restorable: restorable({
          status: row.status,
          source: row.source,
          edited: JSON.parse(row.edited) as string[],
        }),
      })),
    played: others
      .filter((row) => row.starts_at <= now)
      .slice(-PLAYED_LIMIT)
      .reverse()
      .map((row) => ({
        ...line(row, zone, links),
        result:
          row.goals_for === null && row.result === null
            ? null
            : {
                goalsFor: row.goals_for as number | null,
                goalsAgainst: row.goals_against as number | null,
                decidedIn: row.decided_in as string | null,
                result: row.result as string | null,
                source: row.result_source as string | null,
              },
        wrapUp: wrapUp.has(row.id),
      })),
    players: teamMemberIds(sql, id).length,
    attention: teamAlertViews(sql, id, now),
  };
}

export type GamedayPlayer = {
  personId: string;
  name: string;
  number: string;
  rank: Rank | null;
  /** Ranked positions, first choice first; a Goalie is G. */
  positions: Position[];
  /** Can be reached in Discord: the one test a nudge uses. */
  hasContact: boolean;
  /** Has a suspension a Captain of this team sees; why is not here. */
  suspended: boolean;
};
export type GamedayPlayers = {
  team: { id: string; name: string; logo: string | null };
  teams: { id: string; name: string; logo: string | null }[];
  count: number;
  /** By first position: C, W, D, G, then those with no answer yet (kind and position null). */
  groups: {
    kind: PlayerKind | null;
    position: Position | null;
    players: GamedayPlayer[];
  }[];
};

const GROUP_ORDER: (Position | null)[] = ["C", "W", "D", "G", null];

/** `GET /api/gameday/players`: one team's players by position. No phone numbers, no reasons. */
export function gamedayPlayers(
  sql: Sql,
  caller: Pick<GamedayCaller, "rank" | "manager">,
  teamId: unknown,
  roles: RankRoles,
): GamedayPlayers {
  const id = gamedayTeam(sql, caller, teamId, "read");
  const accounts = new Set(
    sql
      .exec<{ person_id: string }>("SELECT person_id FROM profiles")
      .toArray()
      .map((row) => row.person_id),
  );
  const suspended = new Set(
    sql
      .exec<{ person_id: string; team_id: string | null }>(
        "SELECT person_id, team_id FROM suspensions WHERE state = 'active'",
      )
      .toArray()
      .filter((row) => suspensionShownTo(sql, row, id))
      .map((row) => row.person_id),
  );
  const members = teamMemberIds(sql, id).flatMap((personId) => {
    const person = sql
      .exec<{ name: string; number: string; member_name: string | null }>(
        `SELECT people.name, people.number, members.name AS member_name
         FROM people LEFT JOIN profiles ON profiles.person_id = people.id LEFT JOIN members ON members.id = profiles.discord_id
         WHERE people.id = ? AND people.merged_into IS NULL`,
        personId,
      )
      .toArray()[0];
    if (!person) return [];
    const positions = rankedPositions(
      playerKind(sql, personId, id),
      skaterPositions(sql, personId, id),
    );
    const player: GamedayPlayer = {
      personId,
      name: person.name || person.member_name || "Player",
      number: person.number,
      rank: effectiveRank(sql, roles, personId, id),
      positions: positions.map((p) => p.position),
      hasContact: accounts.has(personId),
      suspended: suspended.has(personId),
    };
    return [player];
  });
  const groups = GROUP_ORDER.map((position) => ({
    kind: (position === null
      ? null
      : position === "G"
        ? "goalie"
        : "skater") as PlayerKind | null,
    position,
    players: members
      .filter((m) => (m.positions[0] ?? null) === position)
      .sort(
        (a, b) =>
          a.name.localeCompare(b.name) || a.personId.localeCompare(b.personId),
      ),
  })).filter((group) => group.players.length);
  return {
    team: teamRef(sql, id),
    teams: gamedayTeams(sql, caller, "read").map((team) => teamRef(sql, team)),
    count: members.length,
    groups,
  };
}
