import { answersFor, shownAnswers } from "./availability";
import { teamMemberIds } from "./card";
import { gameDuties } from "./duties";
import { suspendedAmong } from "./eligibility";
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
  todaysGame,
  WRAP_UP_OPEN,
} from "./gameday";
import { resultView } from "./gameday-captain-view";
import { leagueLinked } from "./league/active";
import { removable } from "./manual-player";
import { nudgeReach } from "./nudges";
import {
  type PlayerKind,
  type Position,
  rankedPositions,
  type SkaterPosition,
} from "./positions";
import { effectiveRank, type Rank, type RankRoles } from "./ranks";
import { restorable } from "./restorable";
import { readRoster, slotKind, slotLine, slotOrder, slotWords } from "./roster";
import { gameSettings } from "./settings";
import { benchCount, seated, waitingFor } from "./waitlist";

type Sql = Pick<SqlStorage, "exec">;

/** Upcoming and played games Home lists; the rest is one scroll away on the dashboard. */
const UPCOMING_LIMIT = 10;
const PLAYED_LIMIT = 5;
/** Ids bound to one query: SQLite in a Durable Object allows 100 bound values. */
const ID_BATCH = 90;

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
  /** How many duties the team has on for this game, so Home reserves their panel before it is read. */
  duties: number;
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
  /** The team's listed subs. */
  subs: number;
  /** Open alerts of the team: the rows Discord's alerts are made from. */
  attention: ReturnType<typeof teamAlertViews>;
  /** The team has a league source, so Sync now has something to ask. */
  leagueLinked: boolean;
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

/** The people of a set of ids, by id: one query for a whole request. */
function peopleOf(sql: Sql, ids: string[]): Map<string, PersonRef> {
  const found = new Map<string, PersonRef>();
  for (let at = 0; at < ids.length; at += ID_BATCH) {
    const chunk = ids.slice(at, at + ID_BATCH);
    for (const row of sql
      .exec<{ id: string; name: string; number: string }>(
        `SELECT id, name, number FROM people WHERE id IN (${chunk.map(() => "?").join(",")})`,
        ...chunk,
      )
      .toArray())
      found.set(row.id, {
        id: row.id,
        name: row.name || "Player",
        number: row.number,
      });
  }
  return found;
}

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

/** What one request shares between its games: the team's members, who a nudge reaches, the goalies. */
type StandingContext = {
  members: string[];
  goalies: Set<string>;
  reach: Map<string, string[]>;
  names: Map<string, PersonRef>;
};

function standing(
  sql: Sql,
  gameId: string,
  context: StandingContext,
): GameStanding {
  const answers = answersFor(sql, gameId);
  const answered = new Set(answers.map((row) => row.person_id));
  // Playing, as the card counts: a suspended player and a waiting one are not In here.
  const playing = seated(sql, gameId);
  const roster = readRoster(sql, gameId);
  const reach = context.reach.get(gameId) ?? [];
  return {
    in: playing.size,
    noReply: context.members.filter((id) => !answered.has(id)).length,
    lineup: roster?.state ?? null,
    duties: gameDuties(sql, gameId).length,
    hasGoalie: roster
      ? roster.slots.some((s) => slotKind(s.slot) === "goal" && s.personId)
      : [...playing].some((id) => context.goalies.has(id)),
    nudge: {
      count: reach.length,
      people: reach
        .flatMap((id) => context.names.get(id) ?? [])
        .sort(
          (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
        ),
    },
  };
}

/** Skater or Goalie for each person on this team: the team's own answer, else the person's. */
function kindsOf(sql: Sql, teamId: string): Map<string, PlayerKind> {
  const kinds = new Map<string, PlayerKind>();
  for (const row of sql
    .exec<{ person_id: string; kind: PlayerKind }>(
      "SELECT person_id, kind FROM player_kinds WHERE team_id IN (?, '') ORDER BY team_id <> ''",
      teamId,
    )
    .toArray())
    kinds.set(row.person_id, row.kind);
  return kinds;
}

/** A person's ranked positions on a team, first choice first; a Goalie is G. The one reader Game Day's players and the game page share. */
function rankedPositionsOf(sql: Sql, teamId: string) {
  const kinds = kindsOf(sql, teamId);
  const ranked = new Map<string, SkaterPosition[]>();
  for (const row of sql
    .exec<{ person_id: string; position: SkaterPosition }>(
      "SELECT person_id, position FROM position_ranks WHERE rank IS NOT NULL AND position <> 'G' ORDER BY rank",
    )
    .toArray())
    ranked.set(row.person_id, [
      ...(ranked.get(row.person_id) ?? []),
      row.position,
    ]);
  return (personId: string) => {
    const kind = kinds.get(personId) ?? null;
    return rankedPositions(
      kind,
      kind === "goalie" ? [] : (ranked.get(personId) ?? []),
    );
  };
}

/** The headcount of one game as Home's rows show it, with the seat counts and limits the card shows. */
export function gameCounts(sql: Sql, gameId: string, teamId: string) {
  const members = teamMemberIds(sql, teamId);
  const kinds = kindsOf(sql, teamId);
  const {
    in: playing,
    noReply,
    hasGoalie,
    lineup,
  } = standing(sql, gameId, {
    members,
    goalies: new Set(
      [...kinds].filter(([, kind]) => kind === "goalie").map(([id]) => id),
    ),
    reach: new Map(),
    names: new Map(),
  });
  const bench = benchCount(sql, gameId);
  const settings = gameSettings(sql, teamId);
  return {
    in: playing,
    noReply,
    hasGoalie,
    lineup,
    skaters: bench.skaters,
    goalies: bench.goalies,
    waitlist: bench.waitlist,
    minDressed: settings.min_dressed,
    maxDressed: settings.max_dressed,
  };
}

/** The lineup the players were told: the published one only, by line; null while none is out (a draft is never shown). No ratings travel with it. */
export function publishedLineup(sql: Sql, gameId: string) {
  const roster = readRoster(sql, gameId);
  if (roster?.state !== "published" || !roster.publishedSlots) return null;
  const lines: {
    kind: ReturnType<typeof slotKind>;
    number: number;
    slots: { slot: string; label: string; personId: string }[];
  }[] = [];
  for (const spot of [...roster.publishedSlots].sort((a, b) =>
    slotOrder(a.slot, b.slot),
  )) {
    const kind = slotKind(spot.slot);
    const number = slotLine(spot.slot);
    let line = lines.find((l) => l.kind === kind && l.number === number);
    if (!line) {
      line = { kind, number, slots: [] };
      lines.push(line);
    }
    line.slots.push({
      slot: spot.slot,
      label: slotWords(spot.slot),
      personId: spot.personId,
    });
  }
  return { at: roster.publishedAt, lines };
}

/** The players of a game's team with their answers: the rows of the game page. A suspended In counts Out, as on the card. */
export function gameRoster(
  sql: Sql,
  roles: RankRoles,
  gameId: string,
  teamId: string,
) {
  const answers = new Map(
    shownAnswers(sql, gameId).map((row) => [row.person_id, row]),
  );
  const members = teamMemberIds(sql, teamId);
  const memberSet = new Set(members);
  // Everyone who answered counts toward the headcount, so they are rows too: subs and guests after the team.
  const everyone = [
    ...members,
    ...[...answers.keys()].filter((id) => !memberSet.has(id)),
  ];
  const out = suspendedAmong(sql, gameId, everyone);
  const places = new Map(
    waitingFor(sql, gameId).map((waiter) => [waiter.personId, waiter.place]),
  );
  const positionsOf = rankedPositionsOf(sql, teamId);
  const people = new Map<
    string,
    { name: string; number: string; merged: boolean }
  >();
  for (let at = 0; at < everyone.length; at += ID_BATCH) {
    const chunk = everyone.slice(at, at + ID_BATCH);
    for (const row of sql
      .exec<{
        id: string;
        name: string;
        number: string;
        merged_into: string | null;
      }>(
        `SELECT id, name, number, merged_into FROM people WHERE id IN (${chunk.map(() => "?").join(",")})`,
        ...chunk,
      )
      .toArray())
      people.set(row.id, {
        name: row.name,
        number: row.number,
        merged: row.merged_into !== null,
      });
  }
  return everyone
    .flatMap((personId) => {
      const person = people.get(personId);
      const row = answers.get(personId);
      const member = memberSet.has(personId);
      if (member ? !person || person.merged : false) return [];
      const place = places.get(personId) ?? null;
      const rank = member ? effectiveRank(sql, roles, personId, teamId) : null;
      return [
        {
          personId,
          name: person?.name || "Player",
          number: person?.number ?? "",
          kind: member
            ? ("member" as const)
            : row?.guest === 1
              ? ("guest" as const)
              : ("sub" as const),
          position: positionsOf(personId)[0]?.position ?? null,
          mark: rank === "captain" || rank === "alternate" ? rank : null,
          answer: row
            ? place !== null && row.status === "in"
              ? ("waiting" as const)
              : row.status
            : ("none" as const),
          place,
          answeredAt: row?.set_at ?? null,
          suspended: out.has(personId),
        },
      ];
    })
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) || a.personId.localeCompare(b.personId),
    );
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
  const id = gamedayTeam(sql, caller, teamId);
  const todayId = todaysGame(sql, id, now, zone);
  const rows = (
    where: string,
    order: string,
    limit: number,
    ...bind: unknown[]
  ) =>
    sql
      .exec<GameRow>(
        `SELECT g.* FROM games g WHERE g.team_id = ? AND g.archived_at IS NULL AND ${where} ORDER BY ${order} LIMIT ?`,
        id,
        ...bind,
        limit,
      )
      .toArray();
  const live = "g.status NOT IN ('cancelled','postponed')";
  const upcoming = rows(
    `${live} AND g.starts_at > ?`,
    "g.starts_at, g.id",
    UPCOMING_LIMIT + 1,
    now,
  )
    .filter((row) => row.id !== todayId)
    .slice(0, UPCOMING_LIMIT);
  const calledOff = rows(
    "g.status IN ('cancelled','postponed') AND g.starts_at > ?",
    "g.starts_at, g.id",
    CALLED_OFF_LIMIT,
    now,
  );
  const played = rows(
    `${live} AND g.starts_at <= ?`,
    "g.starts_at DESC, g.id DESC",
    PLAYED_LIMIT + 1,
    now,
  )
    .filter((row) => row.id !== todayId)
    .slice(0, PLAYED_LIMIT);
  const wrapUp = new Set(
    played.length
      ? sql
          .exec<{ id: string }>(
            `SELECT g.id FROM games g WHERE g.id IN (${played.map(() => "?").join(",")}) AND ${WRAP_UP_OPEN}`,
            ...played.map((row) => row.id),
          )
          .toArray()
          .map((row) => row.id)
      : [],
  );
  const members = teamMemberIds(sql, id);
  const standingIds = [
    ...(todayId ? [todayId] : []),
    ...upcoming.map((row) => row.id),
  ];
  const reach = new Map(
    standingIds.map((gameId) => [gameId, nudgeReach(sql, gameId, now)]),
  );
  const kinds = kindsOf(sql, id);
  const context: StandingContext = {
    members,
    goalies: new Set(
      [...kinds]
        .filter(([, kind]) => kind === "goalie")
        .map(([person]) => person),
    ),
    reach,
    names: peopleOf(sql, [...new Set([...reach.values()].flat())]),
  };
  return {
    leagueLinked: leagueLinked(sql, id),
    date: dayOf(now, zone),
    team: {
      ...teamRef(sql, id),
      minDressed: gameSettings(sql, id).min_dressed,
    },
    teams: gamedayTeams(sql, caller, "all").map((team) => teamRef(sql, team)),
    today: todayId
      ? {
          ...gamedaySnapshot(sql, todayId, zone, now, links),
          standing: standing(sql, todayId, context),
        }
      : null,
    upcoming: upcoming.map((row) => ({
      ...line(row, zone, links),
      standing: standing(sql, row.id, context),
    })),
    calledOff: calledOff.map((row) => ({
      ...line(row, zone, links),
      restorable: restorable({
        status: row.status,
        source: row.source,
        edited: JSON.parse(row.edited) as string[],
      }),
    })),
    played: played.map((row) => ({
      ...line(row, zone, links),
      result: resultView(sql, row.id),
      wrapUp: wrapUp.has(row.id),
    })),
    players: members.length,
    // Someone who has since joined the team is not a sub.
    subs: sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM team_subs WHERE team_id = ?",
        id,
      )
      .toArray()
      .filter((row) => !members.includes(row.person_id)).length,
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
  /** A way to reach the player exists: a Discord account whose messages are not blocked, or a phone number on file (never shown). */
  hasContact: boolean;
  /** Has a suspension a Captain of this team sees; why is not here. */
  suspended: boolean;
  /** Added by hand to this team with no account: the only players Remove from team takes off. */
  removable: boolean;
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

/** Runs a query for each batch of ids and joins the rows, so no list outgrows the bound-value limit. */
function inBatches<T extends Record<string, SqlStorageValue>>(
  sql: Sql,
  ids: string[],
  query: (marks: string) => string,
): T[] {
  const rows: T[] = [];
  for (let at = 0; at < ids.length; at += ID_BATCH) {
    const chunk = ids.slice(at, at + ID_BATCH);
    rows.push(
      ...sql.exec<T>(query(chunk.map(() => "?").join(",")), ...chunk).toArray(),
    );
  }
  return rows;
}

/** `GET /api/gameday/players`: one team's players by position. No phone numbers, no reasons. */
export function gamedayPlayers(
  sql: Sql,
  caller: Pick<GamedayCaller, "rank" | "manager">,
  teamId: unknown,
  roles: RankRoles,
): GamedayPlayers {
  const id = gamedayTeam(sql, caller, teamId);
  const ids = teamMemberIds(sql, id);
  const teamRoles = new Set(
    sql
      .exec<{ role_id: string }>(
        "SELECT role_id FROM team_roles WHERE team_id = ?",
        id,
      )
      .toArray()
      .map((row) => row.role_id),
  );
  const accounts = new Map(
    sql
      .exec<{ person_id: string; discord_id: string; roles: string }>(
        "SELECT person_id, discord_id, roles FROM profiles",
      )
      .toArray()
      .map((row) => [
        row.person_id,
        { discordId: row.discord_id, roles: JSON.parse(row.roles) as string[] },
      ]),
  );
  const onTeamByRole = (personId: string) =>
    accounts.get(personId)?.roles.some((role) => teamRoles.has(role)) ?? false;
  const blocked = new Set(
    sql
      .exec<{ user_id: string }>(
        "SELECT user_id FROM dm_channels WHERE blocked_at IS NOT NULL",
      )
      .toArray()
      .map((row) => row.user_id),
  );
  const phones = new Set(
    sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM person_phones WHERE phone <> ''",
      )
      .toArray()
      .map((row) => row.person_id),
  );
  const overrides = new Map(
    sql
      .exec("SELECT 1 FROM sqlite_master WHERE name = 'team_rank_overrides'")
      .toArray().length
      ? sql
          .exec<{ person_id: string; rank: Rank }>(
            "SELECT person_id, rank FROM team_rank_overrides WHERE team_id = ?",
            id,
          )
          .toArray()
          .map((row) => [row.person_id, row.rank])
      : [],
  );
  const rankOf = (personId: string): Rank | null => {
    if (!onTeamByRole(personId)) return null;
    const held = accounts.get(personId)?.roles ?? [];
    const holds = (role: string) => Boolean(role) && held.includes(role);
    return (
      overrides.get(personId) ??
      (holds(roles.captainRoleId)
        ? "captain"
        : holds(roles.alternateRoleId)
          ? "alternate"
          : "player")
    );
  };
  const suspended = new Set(
    sql
      .exec<{ person_id: string; team_id: string | null }>(
        "SELECT person_id, team_id FROM suspensions WHERE state = 'active'",
      )
      .toArray()
      .filter((row) => row.team_id === id || onTeamByRole(row.person_id))
      .map((row) => row.person_id),
  );
  const positionsOf = rankedPositionsOf(sql, id);
  const named = new Map(
    inBatches<{
      id: string;
      name: string;
      number: string;
      member_name: string | null;
    }>(
      sql,
      ids,
      (
        marks,
      ) => `SELECT people.id, people.name, people.number, members.name AS member_name
         FROM people LEFT JOIN profiles ON profiles.person_id = people.id LEFT JOIN members ON members.id = profiles.discord_id
         WHERE people.merged_into IS NULL AND people.id IN (${marks})`,
    ).map((row) => [row.id, row]),
  );
  const members = ids.flatMap((personId) => {
    const person = named.get(personId);
    if (!person) return [];
    const discordId = accounts.get(personId)?.discordId;
    const positions = positionsOf(personId);
    const player: GamedayPlayer = {
      personId,
      name: person.name || person.member_name || "Player",
      number: person.number,
      rank: rankOf(personId),
      positions: positions.map((p) => p.position),
      hasContact:
        (discordId !== undefined && !blocked.has(discordId)) ||
        phones.has(personId),
      suspended: suspended.has(personId),
      removable: removable(sql, id, personId),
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
    teams: gamedayTeams(sql, caller, "all").map((team) => teamRef(sql, team)),
    count: members.length,
    groups,
  };
}
