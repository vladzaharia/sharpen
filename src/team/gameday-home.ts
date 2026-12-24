import { Temporal } from "@js-temporal/polyfill";
import { scheduleRange } from "../core/calendar-range";
import { answersFor, goaliesIn, shownAnswers } from "./availability";
import { teamMemberIds } from "./card";
import { contactLimits } from "./contact";
import { gameDuties } from "./duties";
import { suspendedAmong } from "./eligibility";
import {
  CALLED_OFF_LIMIT,
  coachingSeat,
  dayOf,
  type GamedayCaller,
  type GamedayLinks,
  type GamedaySnapshot,
  gamedaySnapshot,
  gamedayTeam,
  gamedayTeams,
  needsWrapUp,
  refusing,
  teamAlertViews,
  teamRef,
  todaysGame,
  WRAP_UP_OPEN,
} from "./gameday";
import { gameResultView, type ScoreRow } from "./gameday-captain-view";
import { leagueLinked } from "./league/active";
import { removable } from "./manual-player";
import { nudgeReach } from "./nudges";
import {
  type PlayerKind,
  type Position,
  personOf,
  rankedPositions,
  skaterRanksByPerson,
  teamPlayerKinds,
} from "./positions";
import { effectiveRank, type Rank, type RankRoles } from "./ranks";
import { restorable } from "./restorable";
import { scheduleRooms, type TeamRoom, teamRooms } from "./rink/room";
import {
  publishedFilled,
  readRoster,
  slotKind,
  slotLine,
  slotOrder,
  slotWords,
} from "./roster";
import { gameSettings } from "./settings";
import { lineupOptions, usesPositions } from "./smartmatch/method";
import { currentSeason } from "./stats";
import { acceptedSpot } from "./sub-seat";
import { fixtureHome, opponentMark, teamMarks } from "./team-marks";
import { benchCount, seated, waitingFor } from "./waitlist";

type Sql = Pick<SqlStorage, "exec">;

/** Upcoming and played games Home lists; Calendar reads all dates in its range separately. */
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
  /** Those of them who are not in goal. A Maybe is not one. */
  skaters: number;
  /** The skaters who could play: the team's, or more when subs came on top. */
  skatersOf: number;
  /** Team members with no answer. */
  noReply: number;
  /** The lineup: none yet, a draft, or published. */
  lineup: "draft" | "published" | null;
  lineupEnabled?: boolean;
  /** A goalie is in the lineup, or answered In when there is no lineup. */
  hasGoalie: boolean;
  /** The goalie who said In: the one in the lineup before another. */
  goalie: string | null;
  /** The named goalie stands in the lineup and has not answered. */
  goalieSilent?: true;
  /** Who a nudge would reach now: the same people the Nudge button messages. */
  nudge: { count: number; people: PersonRef[] };
  /** How many duties the team has on for this game, so Home reserves their panel before it is read. */
  duties: number;
  /** Those of them nobody holds. */
  openDuties: number;
};

/** The few facts of a game Home draws a row from. */
export type GameLine = {
  room?: TeamRoom;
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
  opponentColor: string | null;
  rink: string;
  lockerRoom?: string;
  jersey?: string | null;
  home?: boolean | null;
};

export type GamedayHome = {
  now: number;
  /** Today's date in the server's time zone. */
  date: string;
  team: ReturnType<typeof teamRef> & { minDressed: number };
  /** Every team the caller may open, to draw the team switch. */
  teams: ReturnType<typeof teamRef>[];
  /** The game today: the next one, else the last one that ended today; null on a day without one. */
  today:
    | (GamedaySnapshot & {
        standing: GameStanding;
        /** Roll call not confirmed or no MVP yet; `played` leaves today's game out. */
        wrapUp: boolean;
      })
    | null;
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
  /** Games of this Monday-to-Sunday week that are not called off, played ones included. */
  weekGames: number;
  /** Wins, losses (overtime and shootout ones included) and ties of the season's games, as "7–3–1"; null before the first result. */
  record: string | null;
};

export function seasonRecord(sql: Sql, teamId: string): string | null {
  const season = currentSeason(sql, teamId);
  const row = sql
    .exec<{ games: number; wins: number; ties: number }>(
      `SELECT COUNT(*) AS games, COALESCE(SUM(result = 'W'), 0) AS wins, COALESCE(SUM(result = 'T'), 0) AS ties
         FROM games WHERE team_id = ?1 AND kind = 'game' AND result IS NOT NULL
           AND (?2 = '' OR provider || ':' || league_ref || ':' || season_ref = ?2)`,
      teamId,
      season,
    )
    .one();
  const { games, wins, ties } = row;
  return games ? `${wins}–${games - wins - ties}–${ties}` : null;
}

type GameRow = Record<string, SqlStorageValue> &
  ScoreRow & {
    id: string;
    starts_at: number;
    ends_at: number;
    source: string;
    edited: string;
    kind: string;
    opponent: string;
    opponent_team_id: string | null;
    local_time: string;
    rink: string;
    locker_room: string;
    jersey: string | null;
    home: number | null;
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

function roomsFor(sql: Sql, ids: string[], now: number, member: boolean) {
  return member
    ? { private: teamRooms(sql, ids, now) }
    : { schedule: scheduleRooms(sql, ids) };
}

function line(
  row: GameRow,
  zone: string,
  marks: ReturnType<typeof teamMarks>,
  links: GamedayLinks | undefined,
  rooms: ReturnType<typeof roomsFor>,
): GameLine {
  const room = rooms.private?.get(row.id);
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
    ...opponentMark(row, marks, links?.opponentLogo),
    rink: row.rink,
    lockerRoom: room ? row.locker_room : (rooms.schedule?.get(row.id) ?? ""),
    ...(room && { room }),
    jersey: row.jersey,
    home: fixtureHome(row),
  };
}

/** What one request shares between its games: the team's members, who a nudge reaches, the goalies. */
type StandingContext = {
  lineupEnabled: boolean;
  members: string[];
  kinds: ReturnType<typeof teamPlayerKinds>;
  reach: Map<string, string[]>;
  names: Map<string, PersonRef>;
};

function standingFacts(
  sql: Sql,
  gameId: string,
  context: Pick<StandingContext, "members" | "kinds" | "lineupEnabled">,
) {
  const answers = answersFor(sql, gameId);
  const answered = new Set(answers.map((row) => row.person_id));
  // Playing, as the card counts: a suspended player and a waiting one are not In here.
  const playing = seated(sql, gameId);
  const roster = readRoster(sql, gameId);
  const goalies = goaliesIn(sql, gameId, playing, context.kinds, answers);
  const inGoal = roster?.slots.flatMap(({ slot, personId }) =>
    slotKind(slot) === "goal" && personId ? [personId] : [],
  );
  const silent = inGoal?.some((id) => playing.has(id))
    ? undefined
    : inGoal?.find(
        (id) =>
          !answered.has(id) && !suspendedAmong(sql, gameId, inGoal).has(id),
      );
  // A skater who stands in for the night is the goalie, not a skater.
  const nets = new Set([
    ...goalies,
    ...(inGoal ?? []).filter((id) => playing.has(id)),
  ]);
  const skaters = playing.size - nets.size;
  const team = context.members.filter(
    (id) => context.kinds.get(id) !== "goalie" && !nets.has(id),
  );
  return {
    in: playing.size,
    skaters,
    skatersOf: Math.max(
      skaters,
      team.length - suspendedAmong(sql, gameId, team).size,
    ),
    noReply: context.members.filter((id) => !answered.has(id)).length,
    lineup: roster?.state ?? null,
    ...(!roster && !context.lineupEnabled ? { lineupEnabled: false } : {}),
    hasGoalie: inGoal ? inGoal.length > 0 : goalies.length > 0,
    ...(silent ? { goalieSilent: true as const } : {}),
    goalieId:
      inGoal?.find((id) => playing.has(id)) ??
      (inGoal?.length ? (silent ?? null) : (goalies[0] ?? null)),
  };
}

const countsOnly = ({
  goalieId: _,
  ...counts
}: ReturnType<typeof standingFacts>) => counts;

function standing(
  sql: Sql,
  gameId: string,
  context: StandingContext,
): GameStanding {
  const reach = context.reach.get(gameId) ?? [];
  const duties = gameDuties(sql, gameId);
  const { goalieId, ...facts } = standingFacts(sql, gameId, context);
  return {
    ...facts,
    goalie: goalieId && (peopleOf(sql, [goalieId]).get(goalieId)?.name ?? null),
    duties: duties.length,
    openDuties: duties.filter((duty) => !duty.personId).length,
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

/** A person's ranked positions on a team, first choice first; a Goalie is G. */
function rankedPositionsOf(sql: Sql, teamId: string) {
  const kinds = teamPlayerKinds(sql, teamId);
  const ranked = usesPositions(sql, teamId) ? skaterRanksByPerson(sql) : null;
  return (personId: string) =>
    rankedPositions(kinds.get(personId) ?? null, ranked?.get(personId) ?? []);
}

/** The headcount of one game as Home's rows show it, with the seat counts and limits the card shows. */
export function gameCounts(sql: Sql, gameId: string, teamId: string) {
  const members = teamMemberIds(sql, teamId);
  const kinds = teamPlayerKinds(sql, teamId);
  const {
    in: playing,
    noReply,
    hasGoalie,
    lineup,
    lineupEnabled,
  } = standingFacts(sql, gameId, {
    lineupEnabled: lineupOptions(sql, teamId).lineupEnabled,
    members,
    kinds,
  });
  const bench = benchCount(sql, gameId);
  const settings = gameSettings(sql, teamId);
  return {
    in: playing,
    noReply,
    hasGoalie,
    lineup,
    ...(lineupEnabled === false ? { lineupEnabled } : {}),
    skaters: bench.skaters,
    goalies: bench.goalies,
    waitlist: bench.waitlist,
    minDressed: settings.min_dressed,
    maxDressed: settings.max_dressed,
  };
}

/** The lineup the players were told: the published one only, by line; null while none is out (a draft is never shown). No ratings travel with it. */
export function publishedLineup(sql: Sql, gameId: string) {
  return publishedLineups(sql, [gameId]).get(gameId) ?? null;
}

/** Read only the last published snapshot, never the working slots. */
export function publishedLineups(sql: Sql, ids: readonly string[]) {
  const result = new Map<string, ReturnType<typeof publication>>();
  if (!ids.length) return result;
  for (const row of sql
    .exec<{
      game_id: string;
      published_at: number | null;
      published_slots: string;
    }>(
      `SELECT game_id, published_at, published_slots FROM rosters
     WHERE paused = 0 AND state = 'published' AND published_slots IS NOT NULL
     AND game_id IN (SELECT value FROM json_each(?))`,
      JSON.stringify(ids),
    )
    .toArray())
    result.set(row.game_id, publication(row.published_at, row.published_slots));
  return result;
}

function publication(at: number | null, json: string) {
  const lines: {
    kind: ReturnType<typeof slotKind>;
    number: number;
    slots: { slot: string; label: string; personId: string }[];
  }[] = [];
  for (const spot of publishedFilled(json).sort((a, b) =>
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
  return { at, lines };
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
      const spot = row?.guest ? acceptedSpot(sql, gameId, personId) : null;
      const position = positionsOf(personId)[0]?.position ?? null;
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
          position:
            spot?.kind === "goalie"
              ? ("G" as const)
              : spot && position === "G"
                ? null
                : position,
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

/** Calendar carries the same fixture, result and attendance facts as Home.
 * No roster, individual answers, nudge recipients or private game notes. */
export function gamedayCalendar(
  sql: Sql,
  caller: GamedayCaller,
  input: { team: unknown; from?: string; to?: string },
  now: number,
  zone: string,
  links?: GamedayLinks,
) {
  const id = gamedayTeam(sql, caller, input.team);
  const { from, to, start, end } = refusing(() =>
    scheduleRange({ now, zone }, input),
  );
  const rows = sql
    .exec<
      GameRow & {
        wrap_open: number;
        roll_call_confirmed_at: number | null;
        time_zone: string;
      }
    >(
      `SELECT g.*, ${WRAP_UP_OPEN} AS wrap_open
     FROM games g WHERE g.team_id = ? AND g.archived_at IS NULL
       AND g.starts_at < ? AND (g.starts_at >= ? OR (g.status = 'scheduled' AND g.ends_at > ?))
     ORDER BY g.starts_at, g.id`,
      id,
      end,
      start,
      Math.max(start, now),
    )
    .toArray();
  const marks = teamMarks(
    sql,
    rows.map((row) => row.opponent_team_id),
  );
  const context = {
    lineupEnabled: lineupOptions(sql, id).lineupEnabled,
    members: teamMemberIds(sql, id),
    kinds: teamPlayerKinds(sql, id),
  };
  const self = personOf(sql, caller.discordId);
  const rooms = roomsFor(
    sql,
    rows.map((row) => row.id),
    now,
    !!caller.rank(id),
  );
  return {
    team: teamRef(sql, id, caller),
    now,
    from,
    to,
    leagueLinked: leagueLinked(sql, id),
    games: rows.map((row) => {
      const off = row.status === "cancelled" || row.status === "postponed";
      const live = row.status === "scheduled" && row.ends_at > now;
      return {
        ...line(row, zone, marks, links, rooms),
        timeZone: row.time_zone,
        result: gameResultView(row),
        restorable:
          off &&
          restorable({
            status: row.status,
            source: row.source,
            edited: JSON.parse(row.edited) as string[],
          }),
        wrapUp:
          !off &&
          row.starts_at <= now &&
          Boolean(row.wrap_open) &&
          needsWrapUp(sql, {
            id: row.id,
            confirmed: row.roll_call_confirmed_at,
          }),
        standing: live
          ? {
              ...countsOnly(standingFacts(sql, row.id, context)),
              nudgeCount: nudgeReach(sql, row.id, now, caller.discordId).filter(
                (person) => person !== self,
              ).length,
            }
          : null,
      };
    }),
  };
}
export type GamedayCalendar = ReturnType<typeof gamedayCalendar>;

/**
 * `GET /api/gameday/home`: one team's Home. "Today" is the date in the server's time zone, so a
 * 23-hour or 25-hour day at a clock change is still one day.
 */
export function gamedayHome(
  sql: Sql,
  caller: Pick<GamedayCaller, "rank" | "manager"> & { discordId?: string },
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
  const listed = [
    ...(todayId ? [todayId] : []),
    ...played.map((row) => row.id),
  ];
  const wrapUp = new Set(
    listed.length
      ? sql
          .exec<{ id: string; confirmed: number | null }>(
            `SELECT g.id, g.roll_call_confirmed_at AS confirmed FROM games g WHERE g.id IN (${listed.map(() => "?").join(",")}) AND ${WRAP_UP_OPEN}`,
            ...listed,
          )
          .toArray()
          .filter((game) => needsWrapUp(sql, game))
          .map((row) => row.id)
      : [],
  );
  const members = teamMemberIds(sql, id);
  const standingIds = [
    ...(todayId ? [todayId] : []),
    ...upcoming.map((row) => row.id),
  ];
  const reach = new Map(
    standingIds.map((gameId) => [
      gameId,
      nudgeReach(sql, gameId, now, caller.discordId),
    ]),
  );
  const kinds = teamPlayerKinds(sql, id);
  const context: StandingContext = {
    lineupEnabled: lineupOptions(sql, id).lineupEnabled,
    members,
    kinds,
    reach,
    names: peopleOf(sql, [...new Set([...reach.values()].flat())]),
  };
  const marks = teamMarks(
    sql,
    [...upcoming, ...calledOff, ...played].map((row) => row.opponent_team_id),
  );
  const rooms = roomsFor(
    sql,
    [
      ...(todayId ? [todayId] : []),
      ...[...upcoming, ...calledOff, ...played].map((row) => row.id),
    ],
    now,
    !!caller.rank(id),
  );
  const today = Temporal.PlainDate.from(dayOf(now, zone));
  const monday = today.subtract({ days: today.dayOfWeek - 1 });
  const sunday = monday.add({ days: 6 }).toString();
  const weekGames = sql
    .exec<{ starts_at: number }>(
      `SELECT g.starts_at FROM games g WHERE g.team_id = ? AND g.archived_at IS NULL AND ${live} AND g.starts_at > ? AND g.starts_at < ?`,
      id,
      now - 8 * 86400,
      now + 8 * 86400,
    )
    .toArray()
    .map((row) => dayOf(row.starts_at, zone))
    .filter((day) => day >= monday.toString() && day <= sunday).length;
  return {
    now,
    weekGames,
    record: seasonRecord(sql, id),
    leagueLinked: leagueLinked(sql, id),
    date: today.toString(),
    team: {
      ...teamRef(sql, id, caller),
      minDressed: gameSettings(sql, id).min_dressed,
    },
    teams: gamedayTeams(sql, caller, "all").map((team) =>
      teamRef(sql, team, caller),
    ),
    today: todayId
      ? {
          ...gamedaySnapshot(
            sql,
            todayId,
            zone,
            now,
            links,
            caller.discordId,
            coachingSeat(caller, id),
            rooms.private?.get(todayId),
          ),
          standing: standing(sql, todayId, context),
          wrapUp: wrapUp.has(todayId),
        }
      : null,
    upcoming: upcoming.map((row) => ({
      ...line(row, zone, marks, links, rooms),
      standing: standing(sql, row.id, context),
    })),
    calledOff: calledOff.map((row) => ({
      ...line(row, zone, marks, links, rooms),
      restorable: restorable({
        status: row.status,
        source: row.source,
        edited: JSON.parse(row.edited) as string[],
      }),
    })),
    played: played.map((row) => ({
      ...line(row, zone, marks, links, rooms),
      result: gameResultView(row),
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
  team: ReturnType<typeof teamRef>;
  teams: ReturnType<typeof teamRef>[];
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
  caller: Pick<GamedayCaller, "rank" | "manager"> & { discordId?: string },
  teamId: unknown,
  roles: RankRoles,
): GamedayPlayers {
  const id = gamedayTeam(sql, caller, teamId);
  const ids = teamMemberIds(sql, id);
  const limited = contactLimits(sql, caller.discordId).people;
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
        !limited.has(personId) &&
        ((discordId !== undefined && !blocked.has(discordId)) ||
          phones.has(personId)),
      suspended: suspended.has(personId),
      removable: removable(sql, id, personId),
    };
    return [player];
  });
  const match = usesPositions(sql, id);
  const groups = GROUP_ORDER.map((position) => ({
    kind: (position === null
      ? match
        ? null
        : "skater"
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
    team: teamRef(sql, id, caller),
    teams: gamedayTeams(sql, caller, "all").map((team) =>
      teamRef(sql, team, caller),
    ),
    count: members.length,
    groups,
  };
}
