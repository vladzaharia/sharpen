import {
  CHOOSE_POSITION,
  MANUAL_PLAYERS_FULL,
  MANUAL_PLAYERS_MAX,
  REQUEST_OUT_OF_DATE,
} from "../copy";
import type { Core } from "../core/module";
import { InputError } from "../errors";
import { namesOf, numbersOf } from "../people/facts";
import {
  changeAnnouncement,
  gameAnnouncements,
  isAnnouncement,
} from "./announcements";
import { type Answerer, answersOpen } from "./availability";
import { cardPostId } from "./card-post";
import { contactLimits } from "./contact";
import {
  type Duty,
  dutiesOn,
  dutyTurns,
  gameDuties,
  mayHold,
  nextUp,
  seasonOf,
  setDuty,
  skipDuty,
  skippedDuties,
} from "./duties";
import { eventsWithAnswers } from "./event-answers";
import {
  addEvent,
  cancelEvent,
  editEvent,
  eventTeam,
  eventTimes,
  readEvent,
  teamEvents,
} from "./events";
import {
  captainForTeam,
  type GamedayAccess,
  type GamedayCaller,
  type GamedayLinks,
  GamedayRefusal,
  gamedayAccess,
  personNameOf,
  refusing,
  resolveGame,
  revisionOf,
  unseenGame,
} from "./gameday";
import { syncNow } from "./league/jobs";
import { teamMembership } from "./league/matching";
import { addManualPlayer, removeManualPlayer } from "./manual-player";
import { queueAnsweredFor } from "./nudges";
import { setPhone } from "./phone";
import {
  rankedPositions,
  SKATER_POSITIONS,
  savePositions,
  skaterRanksByPerson,
  teamPlayerKinds,
} from "./positions";
import { reliability } from "./reliability";
import { usesPositions } from "./smartmatch/method";
import {
  type AskMode,
  askRoster,
  askStatus,
  type Quiet,
  replyAskFor,
  startAsk,
  stopAsk,
} from "./sub-asks";
import {
  moveSub,
  saveTeamSubs,
  subCandidates,
  subListVersion,
  teamSubs,
  withoutSub,
  withSub,
} from "./subs";
import { opponentMark, teamMarks } from "./team-marks";
import { ASK_STOP_BEFORE } from "./timing";
import {
  benchCount,
  moveIn,
  moveWaiter,
  seated,
  seatFull,
  seatOf,
  toWaitlist,
  waitingFor,
  waitlistPlace,
} from "./waitlist";
import { willCome } from "./who-comes/store";
import { playerName, whoIsIn } from "./whos-in";

/**
 * Game Day's readers and actions for the bench: duties, subs, the waitlist, a player's phone and
 * reliability, and team events. Every one names its team and opens it through `gamedayAccess`
 * (the one access check of Game Day, `gamedayTeam`'s own): Captains and Alternates of the team,
 * and a manager or administrator acting for it. A team the caller may not open and a team that
 * does not exist answer alike. A game, ask, event or person that is not that team's is not found.
 */

type Sql = SqlStorage;

export type BenchCaller = Pick<
  GamedayCaller,
  "discordId" | "rank" | "manager"
> & {
  /** The caller's person; "" for a read that needs none. */
  personId: string;
  /** The server, for the DM that tells a player a number was saved for them. */
  guildId?: string;
  /** The server's name, so a person in two servers knows which one saved it. */
  guildName?: string;
};

const notFound = () => new GamedayRefusal("Not found.", "unknown-game");
const bad = (message: string, field?: string) =>
  new GamedayRefusal(message, "bad-input", field);

/** The team the caller may open, and how; the one refusal for a team that is unseen or absent. */
function open(sql: Sql, caller: BenchCaller, team: unknown) {
  const access = gamedayAccess(sql, caller, team);
  if (!access) throw unseenGame();
  return { team: team as string, access };
}

/**
 * The caller as the domain functions need them. A manager acting for the team is a Captain of that
 * one team for this one call: nothing is stored and no rank is shown, and `gamedayAccess` stays the check.
 */
function whoOf(
  caller: BenchCaller,
  team: string,
  access: GamedayAccess,
): Pick<Answerer, "personId" | "rank"> {
  return {
    personId: caller.personId,
    rank: captainForTeam(caller, team, access).rank,
  };
}

type GameRow = {
  id: string;
  status: string;
  starts_at: number;
  archived_at: number | null;
};

/** The team's game an id names (a merged-away id is followed); another team's game is not found. */
function teamGame(sql: Sql, team: string, gameId: unknown): GameRow {
  const game = resolveGame(sql, gameId);
  if (!game || game.team_id !== team || game.archived_at !== null)
    throw notFound();
  return game;
}

/** A person on the team: a Discord member, a league player or one added by hand. */
function teamPerson(sql: Sql, team: string, personId: unknown): string {
  if (
    typeof personId !== "string" ||
    !teamMembership(sql, team).some(
      (m) => m.personId === personId && (m.discord || m.league || m.manual),
    )
  )
    throw notFound();
  return personId;
}

const text = (value: unknown, field: string): string => {
  if (typeof value !== "string" || !value)
    throw bad(REQUEST_OUT_OF_DATE, field);
  return value;
};

/** Everybody's names, read once for a view that lists them; "" for an id that is nobody's. */
function nameReader(sql: Sql) {
  const names = namesOf(sql);
  return (personId: string) => names.get(personId) ?? "";
}

/** The one rule for whether a manager or administrator acting for a team sees a player's number. Owner decision: they do. */
const managerSeesPhone = () => true;

// Reads ---------------------------------------------------------------------

const dutyVersion = (sql: Sql, gameId: string, duty: string) =>
  sql
    .exec<{ version: number }>(
      "SELECT version FROM game_duties WHERE game_id = ? AND duty = ?",
      gameId,
      duty,
    )
    .toArray()[0]?.version ?? null;

/** How many games a duty can be seen for before they are played. */
const DUTIES_AHEAD = 2;

/** The team's games of the season with who had each duty, newest first: those played and the next ones. */
function dutySeason(
  sql: Sql,
  team: string,
  on: readonly Duty[],
  { from, until }: { from: number; until: number },
  now: number,
  links?: GamedayLinks,
) {
  const nameIn = nameReader(sql);
  const numbers = numbersOf(sql, undefined, team);
  const games = sql
    .exec<GameRow & Record<string, SqlStorageValue>>(
      `SELECT * FROM games WHERE team_id = ? AND starts_at >= ? AND starts_at < ?
         AND status NOT IN ('cancelled', 'postponed')
         AND (archived_at IS NULL OR status IN ('final', 'forfeit')) ORDER BY starts_at, id`,
      team,
      from,
      until,
    )
    .toArray();
  const ahead = games.findIndex(({ starts_at }) => starts_at > now);
  const shown = games
    .slice(0, ahead < 0 ? undefined : ahead + DUTIES_AHEAD)
    .reverse();
  const marks = teamMarks(
    sql,
    shown.map((row) => row.opponent_team_id as string | null),
  );
  const held = new Map<
    string,
    Record<string, { personId: string; name: string; number: string }>
  >();
  for (const row of sql
    .exec<{ game_id: string; duty: Duty; person_id: string }>(
      `SELECT d.game_id, d.duty, d.person_id FROM game_duties d JOIN games g ON g.id = d.game_id
         WHERE g.team_id = ? AND g.starts_at >= ? AND g.starts_at < ? AND d.person_id IS NOT NULL`,
      team,
      from,
      until,
    )
    .toArray())
    if (on.includes(row.duty))
      held.set(row.game_id, {
        ...held.get(row.game_id),
        [row.duty]: {
          personId: row.person_id,
          name: nameIn(row.person_id),
          number: numbers.get(row.person_id) ?? "",
        },
      });
  return shown.map((row) => ({
    id: row.id,
    startsAt: row.starts_at,
    kind: row.kind as string,
    opponent: row.opponent as string,
    ...opponentMark(
      {
        ...row,
        kind: row.kind as string,
        opponent_team_id: row.opponent_team_id as string | null,
      },
      marks,
      links?.opponentLogo,
    ),
    held: held.get(row.id) ?? {},
  }));
}

/** A direct message reaches them: they have an account here and it takes ours. */
const reached = (sql: Sql, personId: string) =>
  sql
    .exec(
      `SELECT 1 FROM profiles p WHERE p.person_id = ?
         AND NOT EXISTS (SELECT 1 FROM dm_channels c WHERE c.user_id = p.discord_id AND c.blocked_at IS NOT NULL)`,
      personId,
    )
    .toArray().length > 0;

/**
 * Each duty the team has on: who holds it for the game, whether the actor may set it and whose turn an open one is.
 * With the turns of every player this season and its games.
 */
export function duties(
  sql: Sql,
  caller: BenchCaller,
  input: { team: unknown; game: unknown },
  now: number,
  links?: GamedayLinks,
) {
  const nameIn = nameReader(sql);
  const { team } = open(sql, caller, input.team);
  const game = teamGame(sql, team, input.game);
  const mayEdit = answersOpen(game, now);
  const numbers = numbersOf(sql, undefined, team);
  const held = new Map(
    gameDuties(sql, game.id).map((row) => [row.duty, row.personId]),
  );
  const skipped = skippedDuties(sql, game.id);
  const seats = seated(sql, game.id);
  const on = dutiesOn(sql, team);
  const season = seasonOf(sql, game.id);
  const turns = dutyTurns(sql, team, { season: season ?? undefined, now });
  return {
    game: game.id,
    duties: on.map((duty) => {
      const personId = held.get(duty);
      return {
        duty,
        /** Nobody brings it this time. */
        skipped: skipped.includes(duty),
        holder: personId ? { personId, name: nameIn(personId) } : null,
        /** The version a set must name as expectedVersion; null while the duty was never set. */
        version: dutyVersion(sql, game.id, duty),
        mayEdit,
        /** Whose turn it is, while it is open. */
        next:
          mayEdit && !personId && !skipped.includes(duty)
            ? nextUp(sql, game.id, duty)
            : null,
      };
    }),
    /** Who may be given a duty: players who are in and hold a seat; while nobody is, whoever has not answered. */
    eligible: [...mayHold(sql, game.id)].map((personId) => ({
      personId,
      name: nameIn(personId),
      in: seats.has(personId),
      /** They hear of it on Discord. */
      told: reached(sql, personId),
    })),
    /** Every player's duties this season; `last` is the newest one that has begun. */
    turns: teamMembership(sql, team)
      .filter((m) => m.discord || m.league || m.manual)
      .map(({ personId }) => ({
        personId,
        name: nameIn(personId),
        number: numbers.get(personId) ?? "",
        turns: turns.get(personId)?.turns ?? 0,
        last: turns.get(personId)?.begun ?? null,
      })),
    season: on.length
      ? dutySeason(
          sql,
          team,
          on,
          season ?? { from: 0, until: Number.MAX_SAFE_INTEGER },
          now,
          links,
        )
      : [],
  };
}

/** The sub list as the read and every sub action show it, with the version a save must name. */
function subListView(sql: Sql, team: string) {
  const nameIn = nameReader(sql);
  const numbers = numbersOf(sql, undefined, team);
  return {
    list: teamSubs(sql, team).map((sub) => ({
      ...sub,
      name: nameIn(sub.personId),
      numeral: numbers.get(sub.personId) ?? "",
    })),
    version: subListVersion(sql, team),
  };
}

/**
 * The team's sub list, who could be asked for each kind of spot, the asks of the game and who may be
 * added to the list. With no game (a team-level read) there are no candidates and no asks.
 */
export function subs(
  sql: Sql,
  caller: BenchCaller,
  input: { team: unknown; game?: unknown },
  now: number,
) {
  const nameIn = nameReader(sql);
  const { team, access } = open(sql, caller, input.team);
  const game =
    input.game === null || input.game === undefined
      ? null
      : teamGame(sql, team, input.game);
  const numbers = numbersOf(sql, undefined, team);
  const named = <T extends { personId: string }>(row: T) => ({
    ...row,
    name: nameIn(row.personId),
  });
  const kinds = teamPlayerKinds(sql, team);
  const ranked =
    !game || usesPositions(sql, team) ? skaterRanksByPerson(sql) : null;
  const positionsOf = (personId: string) =>
    rankedPositions(
      kinds.get(personId) ?? null,
      ranked?.get(personId) ?? [],
    ).map(({ position }) => position);
  const person = (personId: string) => ({
    personId,
    name: nameIn(personId),
    numeral: numbers.get(personId) ?? "",
    positions: positionsOf(personId),
  });
  const list = teamSubs(sql, team);
  const limited = contactLimits(sql, caller.discordId).people;
  const reachable = (p: { personId: string }) => !limited.has(p.personId);
  const skip = new Set([
    ...list.map((sub) => sub.personId),
    ...teamMembership(sql, team).map((m) => m.personId),
  ]);
  const profiles = sql
    .exec<{ person_id: string }>(
      `SELECT DISTINCT profiles.person_id FROM profiles JOIN people ON people.id = profiles.person_id
       WHERE people.merged_into IS NULL`,
    )
    .toArray()
    .filter((row) => !skip.has(row.person_id));
  const addable = profiles
    .map((row) => ({
      personId: row.person_id,
      name: nameIn(row.person_id),
      numeral: numbers.get(row.person_id) ?? "",
      positions: positionsOf(row.person_id),
    }))
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) || a.personId.localeCompare(b.personId),
    );
  // A manager is told nothing of it, and it is said only where it differs from the In count.
  const will = game ? willCome(sql, game.id, now)?.will : undefined;
  const expected =
    game && will !== benchCount(sql, game.id).skaters.in ? will : undefined;
  return {
    now,
    ...(access !== "manager" && { will: expected ?? null }),
    ...subListView(sql, team),
    game: game
      ? {
          startsAt: game.starts_at,
          scheduled: game.status === "scheduled" && !game.archived_at,
        }
      : null,
    addable,
    candidates: game
      ? {
          skater: subCandidates(
            sql,
            game.id,
            { kind: "skater", includeOtherPositions: !!ranked },
            now,
            access !== "manager",
          )
            .filter(reachable)
            .map((who) => named(ranked ? who : { ...who, position: "" })),
          goalie: subCandidates(
            sql,
            game.id,
            { kind: "goalie" },
            now,
            access !== "manager",
          )
            .filter(reachable)
            .map(named),
        }
      : { skater: [], goalie: [] },
    asks: game
      ? askStatus(sql, game.id).map((ask) => {
          // Read the real cutoff even before the alarm has closed the ask.
          const ended =
            ask.state === "asking" &&
            (!answersOpen(game, now) ||
              now >= game.starts_at - ASK_STOP_BEFORE);
          const roster = askRoster(sql, ask.askId, ended);
          return {
            ...ask,
            state: ended ? "ended" : ask.state,
            current:
              !ended && ask.current
                ? {
                    ...ask.current,
                    name: nameIn(ask.current.personId),
                  }
                : null,
            askedPeople: roster.asked.map((entry) => ({
              ...person(entry.personId),
              state: entry.state,
              at: entry.at,
            })),
            upPersonId:
              !ended && ask.current && ask.current.until > now
                ? ask.current.personId
                : null,
            skipped: roster.skipped.map(person),
            next: roster.next.map(person),
            acceptedBy: roster.accepted
              ? {
                  personId: roster.accepted,
                  name: nameIn(roster.accepted),
                  numeral: numbers.get(roster.accepted) ?? "",
                }
              : null,
          };
        })
      : [],
  };
}

export type BenchMay = {
  moveIn: boolean;
  toWaitlist: boolean;
  moveUp: boolean;
  moveDown: boolean;
};

/** Who is in, and what a Captain may do to each row: `may` is keyed by person id. */
export function waitlist(
  sql: Sql,
  caller: BenchCaller,
  input: { team: unknown; game: unknown },
  now: number,
) {
  const { team } = open(sql, caller, input.team);
  const game = teamGame(sql, team, input.game);
  const bench = benchCount(sql, game.id);
  const card = whoIsIn(sql, game.id, "");
  const waiting = waitingFor(sql, game.id);
  const live = answersOpen(game, now);
  const may: Record<string, BenchMay> = {};
  for (const waiter of waiting) {
    const line = waiting.filter((w) => w.kind === waiter.kind).length;
    may[waiter.personId] = {
      moveIn: live,
      toWaitlist: false,
      moveUp: live && waiter.place > 1,
      moveDown: live && waiter.place < line,
    };
  }
  const guests = new Set(
    sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM availability WHERE game_id = ? AND guest = 1",
        game.id,
      )
      .toArray()
      .map((row) => row.person_id),
  );
  for (const group of card.groups) {
    if (group.key === "maybe" || group.key === "none" || group.key === "out")
      continue;
    for (const row of group.rows) {
      if (may[row.personId] || guests.has(row.personId)) continue;
      const seat = seatOf(sql, row.personId, team);
      const count = bench[seat === "goalie" ? "goalies" : "skaters"];
      may[row.personId] = {
        moveIn: false,
        toWaitlist: live && count.max !== null && count.in > count.max,
        moveUp: false,
        moveDown: false,
      };
    }
  }
  // The version a move names, and when the player's answer was last set (the waitlist shows it).
  const answered: Record<string, { version: number; at: number }> = {};
  for (const row of sql
    .exec<{ person_id: string; version: number; set_at: number }>(
      "SELECT person_id, version, set_at FROM availability WHERE game_id = ?",
      game.id,
    )
    .toArray())
    if (may[row.person_id])
      answered[row.person_id] = { version: row.version, at: row.set_at };
  return { game: game.id, whoIsIn: card, bench, may, answered };
}

/** What the waitlist read gives: who is in, the counts, what each row may do, and each row's version and time. */
export type WaitlistRead = ReturnType<typeof waitlist>;

/**
 * How to reach a player: their number and their Discord account. For a Captain or Alternate of a team the player is
 * on, or a manager or administrator acting for the team. The answer is the same shape, all null, whether there is
 * nothing to show or the caller may not see it. A Discord account the bot is blocked by counts as none, as in the
 * players list's `hasContact`.
 */
export function phone(
  sql: Sql,
  caller: BenchCaller,
  input: { team: unknown; person: unknown },
): {
  phone: string | null;
  discordId: string | null;
  discordName: string | null;
} {
  const none = { phone: null, discordId: null, discordName: null };
  const access = gamedayAccess(sql, caller, input.team);
  if (!access || (access === "manager" && !managerSeesPhone())) return none;
  const team = input.team as string;
  const onTeam = teamMembership(sql, team).some(
    (m) => m.personId === input.person && (m.discord || m.league || m.manual),
  );
  if (!onTeam || typeof input.person !== "string") return none;
  if (contactLimits(sql, caller.discordId).people.has(input.person))
    return none;
  // Access to the named team is settled above, so the contact is read directly.
  const account = sql
    .exec<{ discord_id: string; name: string | null }>(
      `SELECT profiles.discord_id, members.name FROM profiles
         LEFT JOIN members ON members.id = profiles.discord_id
        WHERE profiles.person_id = ?
          AND profiles.discord_id NOT IN (SELECT user_id FROM dm_channels WHERE blocked_at IS NOT NULL)`,
      input.person,
    )
    .toArray()[0];
  return {
    phone:
      sql
        .exec<{ phone: string }>(
          "SELECT phone FROM person_phones WHERE person_id = ?",
          input.person,
        )
        .toArray()[0]?.phone ?? null,
    discordId: account?.discord_id ?? null,
    discordName: account?.name ?? null,
  };
}

/**
 * The channel whose game message a published lineup edits, for the line beside Publish. For a Captain or Alternate
 * of the team, or a manager or administrator acting for it; null for anyone else and before there is a message.
 */
export function lineupChannel(
  sql: Sql,
  caller: BenchCaller,
  input: { team: unknown; game: unknown },
): string | null {
  if (!gamedayAccess(sql, caller, input.team)) return null;
  if (typeof input.game !== "string") return null;
  return (
    sql
      .exec<{ channel_id: string }>(
        `SELECT posts.channel_id FROM games JOIN posts ON posts.id = ?
          WHERE games.id = ? AND games.team_id = ?`,
        cardPostId(input.game),
        input.game,
        input.team as string,
      )
      .toArray()[0]?.channel_id ?? null
  );
}

/** A player's reliability on this team. */
export function playerReliability(
  sql: Sql,
  caller: BenchCaller,
  input: { team: unknown; person: unknown },
) {
  const { team } = open(sql, caller, input.team);
  const person = teamPerson(sql, team, input.person);
  return { personId: person, reliability: reliability(sql, person, team) };
}

/** The team's events overlapping [from, to), cancelled ones included. */
export function events(
  sql: Sql,
  caller: BenchCaller,
  input: { team: unknown; from: unknown; to: unknown },
) {
  const { team } = open(sql, caller, input.team);
  const { from, to } = input;
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    (to as number) <= (from as number)
  )
    throw bad("Choose a start and an end.", "from");
  return {
    events: eventsWithAnswers(
      sql,
      teamEvents(sql, [team], from as number, to as number, true),
    ).map(({ event, counts, answers }) => ({
      ...event,
      counts,
      answers: answers.map(({ personId, name, numeral, status }) => ({
        personId,
        name,
        numeral,
        answer: status,
      })),
    })),
    mayManage: true,
  };
}

// Actions -------------------------------------------------------------------

/** What an action returns: the stored value it changed, or the stored value a stale version found. */
export type BenchResult =
  | { saved: true; changed: boolean; current: object | null; revision?: number }
  | {
      conflict: { current: object; by: string | null; at: number };
      revision?: number;
    }
  /** A move in past the seat's maximum asks first: nothing changed, and the same move with `anyway` takes it. */
  | {
      confirm: { seat: "skaters" | "goalies"; in: number; max: number };
      revision?: number;
    };

const BENCH_ACTIONS = [
  "move-in",
  "to-waitlist",
  "move-up",
  "move-down",
  "set-duty",
  "clear-duty",
  "skip-duty",
  "unskip-duty",
] as const;

type Held = { version: number; set_by: string; set_at: number };

const answerHeld = (sql: Sql, gameId: string, personId: string) =>
  sql
    .exec<Held>(
      "SELECT version, set_by, set_at FROM availability WHERE game_id = ? AND person_id = ?",
      gameId,
      personId,
    )
    .toArray()[0];

const rowView = (sql: Sql, gameId: string, personId: string) => ({
  personId,
  place: waitlistPlace(sql, gameId, personId),
  version: answerHeld(sql, gameId, personId)?.version ?? null,
});

function expected(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!Number.isInteger(value))
    throw bad(REQUEST_OUT_OF_DATE, "expectedVersion");
  return value as number;
}

/** A waitlist move or a duty change for one game of the team. */
export function benchAction(
  sql: Sql,
  caller: BenchCaller,
  now: number,
  input: Record<string, unknown>,
): BenchResult {
  const action = input.action;
  if (!BENCH_ACTIONS.includes(action as (typeof BENCH_ACTIONS)[number]))
    throw new GamedayRefusal("Unknown action.", "unknown-action");
  const { team, access } = open(sql, caller, input.team);
  const game = teamGame(sql, team, input.game);
  const who = whoOf(caller, team, access);
  const version = expected(input.expectedVersion);
  const skip = action === "skip-duty" || action === "unskip-duty";
  if (skip || action === "set-duty" || action === "clear-duty") {
    const duty = text(input.duty, "duty") as Duty;
    const holder =
      skip || action === "clear-duty" || input.personId === null
        ? null
        : text(input.personId, "personId");
    const before = sql
      .exec<{
        person_id: string | null;
        version: number;
        set_by: string;
        set_at: number;
      }>(
        "SELECT person_id, version, set_by, set_at FROM game_duties WHERE game_id = ? AND duty = ?",
        game.id,
        duty,
      )
      .toArray()[0];
    const view = (): object => ({
      duty,
      holder:
        gameDuties(sql, game.id).find((d) => d.duty === duty)?.personId ?? null,
      version: dutyVersion(sql, game.id, duty),
      skipped: skippedDuties(sql, game.id).includes(duty),
    });
    if (!dutiesOn(sql, team).includes(duty))
      throw bad("That duty is not on for this team.", "duty");
    if (version !== undefined && (before?.version ?? null) !== version)
      return {
        conflict: {
          current: view(),
          by: before ? personNameOf(sql, before.set_by) : null,
          at: before?.set_at ?? 0,
        },
        revision: revisionOf(sql, game.id),
      };
    const was = view();
    if (skip) skipDuty(sql, who, game.id, duty, action === "skip-duty", now);
    else setDuty(sql, who, game.id, duty, holder, now);
    const current = view();
    return {
      saved: true,
      changed: JSON.stringify(was) !== JSON.stringify(current),
      current,
      revision: revisionOf(sql, game.id),
    };
  }
  const personId = text(input.personId, "personId");
  const held = answerHeld(sql, game.id, personId);
  if (!held) throw notFound();
  if (version !== undefined && held.version !== version)
    return {
      conflict: {
        current: rowView(sql, game.id, personId),
        by: personNameOf(sql, held.set_by),
        at: held.set_at,
      },
      revision: revisionOf(sql, game.id),
    };
  if (action === "move-in" && input.anyway !== true) {
    const full = seatFull(sql, { id: game.id, team_id: team }, personId);
    if (full)
      return {
        confirm: {
          seat: full.seat === "goalie" ? "goalies" : "skaters",
          in: full.in,
          max: full.max,
        },
        revision: revisionOf(sql, game.id),
      };
  }
  const before = rowView(sql, game.id, personId);
  if (action === "move-in") moveIn(sql, who, game.id, personId, now);
  else if (action === "to-waitlist")
    toWaitlist(sql, who, game.id, personId, now);
  else
    moveWaiter(sql, who, game.id, personId, action === "move-up" ? -1 : 1, now);
  const current = rowView(sql, game.id, personId);
  return {
    saved: true,
    changed:
      before.place !== current.place || before.version !== current.version,
    current: { ...current, bench: benchCount(sql, game.id) },
    revision: revisionOf(sql, game.id),
  };
}

/** They said no to this game themselves: to a request, or by their own Out. */
const saidNoThemselves = (sql: Sql, gameId: string, personId: string) =>
  sql
    .exec(
      `SELECT 1 FROM sub_ask_people p JOIN sub_asks a ON a.id = p.ask_id
       WHERE a.game_id = ?1 AND p.person_id = ?2 AND p.state = 'declined' AND p.answered_by IS NULL
       UNION SELECT 1 FROM availability
       WHERE game_id = ?1 AND person_id = ?2 AND status = 'out' AND set_by = ?2`,
      gameId,
      personId,
    )
    .toArray().length > 0;

const SUB_ACTIONS = [
  "sub-list-save",
  "add",
  "remove",
  "move",
  "ask-start",
  "ask-stop",
  "ask-reply",
] as const;
const SUB_LIST_ACTIONS: string[] = ["sub-list-save", "add", "remove", "move"];

const updatedAt = (sql: Sql, team: string) =>
  sql
    .exec<{ updated_at: number }>(
      "SELECT updated_at FROM team_sub_lists WHERE team_id = ?",
      team,
    )
    .toArray()[0]?.updated_at ?? 0;

/** The sub list and the asks for a spot. `quiet` is the server's quiet hours (null while Teams is off). */
export function subAction(
  core: Core,
  caller: BenchCaller,
  now: number,
  input: Record<string, unknown>,
  quiet: Quiet | undefined,
): BenchResult {
  const sql = core.storage.sql;
  const action = input.action;
  if (!SUB_ACTIONS.includes(action as (typeof SUB_ACTIONS)[number]))
    throw new GamedayRefusal("Unknown action.", "unknown-action");
  const { team, access } = open(sql, caller, input.team);
  const who = whoOf(caller, team, access);
  if (SUB_LIST_ACTIONS.includes(action as string)) {
    const version = input.expectedVersion;
    if (!Number.isInteger(version))
      throw bad(REQUEST_OUT_OF_DATE, "expectedVersion");
    if (version !== subListVersion(sql, team))
      return {
        conflict: {
          current: subListView(sql, team),
          by: null,
          at: updatedAt(sql, team),
        },
      };
    const before = teamSubs(sql, team);
    const current = before.map(({ personId, position }) => ({
      personId,
      position,
    }));
    let next: { personId: string; position: string }[];
    if (action === "sub-list-save") {
      if (!Array.isArray(input.list)) throw bad(REQUEST_OUT_OF_DATE, "list");
      next = input.list.map((entry) => {
        const row = (entry ?? {}) as Record<string, unknown>;
        return {
          personId: text(row.personId, "personId"),
          position: text(row.position, "position"),
        };
      });
    } else {
      const personId = text(input.personId, "personId");
      next =
        action === "add"
          ? withSub(current, personId, text(input.position, "position"))
          : action === "move"
            ? moveSub(
                current,
                personId,
                text(input.position, "position"),
                input.to as number,
              )
            : withoutSub(current, personId);
    }
    const saved = saveTeamSubs(sql, who, team, next, now);
    return {
      saved: true,
      changed: JSON.stringify(saved) !== JSON.stringify(before),
      current: subListView(sql, team),
    };
  }
  if (action === "ask-stop" || action === "ask-reply") {
    const askId = text(input.askId, "askId");
    const ask = sql
      .exec<{ game_id: string; team_id: string }>(
        "SELECT a.game_id, g.team_id FROM sub_asks a JOIN games g ON g.id = a.game_id WHERE a.id = ?",
        askId,
      )
      .toArray()[0];
    if (!ask || ask.team_id !== team) throw notFound();
    const was = askStatus(sql, ask.game_id).find((a) => a.askId === askId);
    let answered = false;
    let told = true;
    let reply: ReturnType<typeof replyAskFor>["state"] | undefined;
    if (action === "ask-stop") stopAsk(sql, who, askId, now);
    else {
      if (!quiet || (input.reply !== "accept" && input.reply !== "decline"))
        throw bad(REQUEST_OUT_OF_DATE);
      const personId = text(input.personId, "personId");
      const stood = askRoster(sql, askId).asked.find(
        (one) => one.personId === personId,
      )?.state;
      const no = saidNoThemselves(sql, ask.game_id, personId);
      reply = replyAskFor(
        sql,
        who,
        askId,
        personId,
        input.reply,
        now,
        quiet,
      ).state;
      const stands = askRoster(sql, askId).asked.find(
        (one) => one.personId === personId,
      )?.state;
      answered = stood !== stands;
      // A yes passed on, or one taken back: the sub is told.
      if (
        answered &&
        (stands === "yes" || (stood === "yes" && stands === "no"))
      ) {
        told = queueAnsweredFor(
          core,
          ask.game_id,
          personId,
          stands === "yes" ? "in" : "out",
          {
            name: playerName(sql, who.personId),
            rank:
              access === "manager"
                ? "manager"
                : who.rank(team) === "captain"
                  ? "captain"
                  : "alternate",
          },
          now,
        );
        // Their own no is never replaced behind their back.
        if (!told && no && stands === "yes") throw bad(REQUEST_OUT_OF_DATE);
      }
    }
    const current =
      askStatus(sql, ask.game_id).find((a) => a.askId === askId) ?? null;
    return {
      saved: true,
      changed: answered || was?.state !== current?.state,
      // How the sub stands now: an answer that came first is kept. No message can reach some.
      current:
        reply && current
          ? { ...current, reply, ...(!told && { told }) }
          : current,
      revision: revisionOf(sql, ask.game_id),
    };
  }
  const game = teamGame(sql, team, input.game);
  if (!quiet) throw bad(REQUEST_OUT_OF_DATE);
  if (
    input.availableOnly !== undefined &&
    (input.availableOnly !== true || access === "manager")
  )
    throw bad(REQUEST_OUT_OF_DATE, "availableOnly");
  const personIds = Array.isArray(input.personIds)
    ? input.personIds.map((id) => text(id, "personIds"))
    : [];
  const ask = startAsk(
    sql,
    who,
    game.id,
    {
      kind: input.kind as "skater" | "goalie",
      position: typeof input.position === "string" ? input.position : undefined,
      mode: input.mode as AskMode,
      personIds,
      availableOnly: input.availableOnly === true,
      too: input.too === true,
    },
    now,
    quiet,
  );
  return {
    saved: true,
    changed: true,
    current: askStatus(sql, game.id).find((a) => a.askId === ask.id) ?? null,
    revision: revisionOf(sql, game.id),
  };
}

/** Replays must still be for an event of the team the caller can manage. */
export function authorizeEventReplay(
  sql: Sql,
  team: string,
  input: Record<string, unknown>,
  requestId: string,
  result: BenchResult,
  actorId: string,
) {
  const current =
    "conflict" in result
      ? result.conflict.current
      : "current" in result
        ? result.current
        : null;
  if (isAnnouncement(input.action)) {
    const game = teamGame(sql, team, input.gameId);
    if (
      current &&
      !gameAnnouncements(sql, team, game.id, {
        actorId,
        id:
          input.action === "announcement-add"
            ? requestId
            : text(input.announcementId, "announcementId"),
      }).some(
        (note) => "version" in current && current.version === note.version,
      )
    )
      throw notFound();
    return;
  }
  if (current && "gameId" in current && current.gameId != null)
    teamGame(sql, team, current.gameId);
  const id = input.action === "event-add" ? requestId : input.eventId;
  if (typeof id !== "string" || eventTeam(sql, id) !== team) throw notFound();
}

const EVENT_ACTIONS = ["event-add", "event-edit", "event-cancel"] as const;

const optionalText = (value: unknown, field: string) => {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw bad(REQUEST_OUT_OF_DATE, field);
  return value;
};

/** Team gatherings and private game announcements share the same management and replay checks. */
export function eventAction(
  sql: Sql,
  caller: BenchCaller,
  now: number,
  input: Record<string, unknown>,
  zone: string,
  requestId: string,
): BenchResult {
  const action = input.action;
  if (
    !isAnnouncement(action) &&
    !EVENT_ACTIONS.includes(action as (typeof EVENT_ACTIONS)[number])
  )
    throw new GamedayRefusal("Unknown action.", "unknown-action");
  const { team } = open(sql, caller, input.team);
  if (isAnnouncement(action)) {
    const game = teamGame(sql, team, input.gameId);
    if (input.audience !== undefined && input.audience !== "team")
      throw bad(REQUEST_OUT_OF_DATE, "audience");
    const actor = {
      teamId: team,
      gameId: game.id,
      personId: caller.personId,
      discordId: caller.discordId,
    };
    const message = () => optionalText(input.text, "text") ?? "";
    if (action === "announcement-add")
      return changeAnnouncement(
        sql,
        actor,
        { action, id: requestId, text: message() },
        now,
      );
    const id = text(input.announcementId, "announcementId");
    if (!Number.isSafeInteger(input.expectedVersion))
      throw bad(REQUEST_OUT_OF_DATE, "expectedVersion");
    const expectedVersion = input.expectedVersion as number;
    return changeAnnouncement(
      sql,
      actor,
      action === "announcement-remove"
        ? { action, id, expectedVersion }
        : { action, id, expectedVersion, text: message() },
      now,
    );
  }
  const who = { personId: caller.personId, mayManage: true };
  if (
    input.confirmGameStartsAt !== undefined &&
    !Number.isSafeInteger(input.confirmGameStartsAt)
  )
    throw bad(REQUEST_OUT_OF_DATE, "gameId");
  const fields = {
    gameId:
      input.gameId === null || input.gameId === undefined
        ? input.gameId
        : teamGame(sql, team, input.gameId).id,
    confirmGameStartsAt: input.confirmGameStartsAt as number | undefined,
    title: optionalText(input.title, "title"),
    place: optionalText(input.place, "place"),
    note: optionalText(input.note, "note"),
  };
  const local = [input.date, input.start, input.end];
  const times = () => {
    if (local.some((v) => typeof v !== "string"))
      throw bad("Choose a date, a start and an end.", "date");
    return eventTimes(
      {
        date: input.date as string,
        start: input.start as string,
        endDate: optionalText(input.endDate, "endDate"),
        end: input.end as string,
      },
      zone,
    );
  };
  if (action === "event-add") {
    const { startsAt, endsAt } = times();
    const event = addEvent(
      sql,
      who,
      team,
      { ...fields, title: fields.title ?? "", startsAt, endsAt, id: requestId },
      now,
    );
    return { saved: true, changed: true, current: event };
  }
  const eventId = text(input.eventId, "eventId");
  const event = readEvent(sql, eventId);
  if (!event || event.teamId !== team) throw notFound();
  const version = input.expectedVersion;
  if (!Number.isInteger(version))
    throw bad(REQUEST_OUT_OF_DATE, "expectedVersion");
  const actor = { ...who, teamId: team };
  if (action === "event-cancel") {
    if (!event.cancelled && event.version !== version)
      return conflict(sql, event);
    const done = cancelEvent(sql, actor, eventId, version as number, now);
    return { saved: true, changed: !event.cancelled, current: done };
  }
  if (event.version !== version) return conflict(sql, event);
  const patch =
    input.endDate !== undefined || local.some((v) => v !== undefined)
      ? times()
      : {};
  const done = editEvent(
    sql,
    actor,
    eventId,
    { ...fields, ...patch },
    version as number,
    now,
  );
  return {
    saved: true,
    changed: done.version !== event.version,
    current: done,
  };
}

function conflict(
  sql: Sql,
  event: { id: string; version: number },
): BenchResult {
  const by = sql
    .exec<{ updated_by: string; updated_at: number }>(
      "SELECT updated_by, updated_at FROM team_events WHERE id = ?",
      event.id,
    )
    .toArray()[0];
  return {
    conflict: {
      current: event,
      by: by ? personNameOf(sql, by.updated_by) : null,
      at: by?.updated_at ?? 0,
    },
  };
}

const PEOPLE_ACTIONS = ["player-add", "phone-set", "player-remove"] as const;

/** What the people actions keep of a person: never the number. */
type Added = { personId: string; name: string; jersey: string; kind: string };

/**
 * Setting a number as Game Day's team access allows it. The team was opened through `gamedayAccess` above, which is the rule
 * (Captain or Alternate of the team, or a manager acting for it), so the dashboard writer is called as the one that has been let in:
 * it validates and normalises the number and writes the audit row ("set", "changed" or "cleared", never the number).
 */
function writePhone(
  sql: Sql,
  caller: BenchCaller,
  personId: string,
  phone: unknown,
  now: number,
  role: "captain" | "alternate" | "manager",
) {
  if (phone !== null && typeof phone !== "string")
    throw bad("Enter a valid phone number.", "phone");
  try {
    setPhone(sql, caller.personId, personId, phone, now, {
      roles: {} as never,
      manager: true,
      role,
      guildId: caller.guildId,
      guildName: caller.guildName,
    });
  } catch (error) {
    if (error instanceof InputError && !(error instanceof GamedayRefusal))
      throw bad(error.message, "phone");
    throw error;
  }
}

/**
 * Add player and a Captain's phone number, for one team. The number travels only in this request: the ledger keeps a digest of
 * it (the Workshop swaps it before the request is stored), the result never carries it and the audit row never names it.
 */
export function peopleAction(
  sql: Sql,
  caller: BenchCaller,
  now: number,
  input: Record<string, unknown>,
): BenchResult {
  const action = input.action;
  if (!PEOPLE_ACTIONS.includes(action as (typeof PEOPLE_ACTIONS)[number]))
    throw new GamedayRefusal("Unknown action.", "unknown-action");
  const { team, access } = open(sql, caller, input.team);
  if (action === "phone-set") {
    const personId = teamPerson(sql, team, input.personId);
    writePhone(sql, caller, personId, input.phone ?? null, now, access);
    return { saved: true, changed: true, current: { personId } };
  }
  const who = captainForTeam(caller, team, access);
  if (action === "player-remove") {
    const personId = teamPerson(sql, team, input.personId);
    refusing(() =>
      removeManualPlayer(sql, who, now, { teamId: team, personId }),
    );
    return { saved: true, changed: true, current: { personId } };
  }
  const position = input.position;
  const kind = input.kind;
  if (
    kind === "skater" &&
    !SKATER_POSITIONS.includes(position as (typeof SKATER_POSITIONS)[number])
  )
    throw bad(CHOOSE_POSITION, "position");
  const phone = typeof input.phone === "string" ? input.phone.trim() : "";
  if (
    input.phone !== undefined &&
    input.phone !== null &&
    typeof input.phone !== "string"
  )
    throw bad("Enter a valid phone number.", "phone");
  const byHand = sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM team_players JOIN people ON people.id = team_players.person_id WHERE team_players.team_id = ? AND people.origin = 'manual'",
      team,
    )
    .one().n;
  if (byHand >= MANUAL_PLAYERS_MAX) throw bad(MANUAL_PLAYERS_FULL);
  const added: Added = refusing(() =>
    addManualPlayer(sql, who, now, {
      teamId: team,
      name: input.name as string,
      jersey: input.jersey as string | number | null | undefined,
      kind: kind as string,
      confirm: input.confirm === true,
    }),
  );
  if (phone) writePhone(sql, caller, added.personId, phone, now, access);
  if (kind === "skater") {
    // The first choice is 1st; the other two follow in the usual order.
    const order = [
      position as string,
      ...SKATER_POSITIONS.filter((p) => p !== position),
    ];
    savePositions(
      sql,
      added.personId,
      {
        kind: "skater",
        ...Object.fromEntries(order.map((p, n) => [p, n + 1])),
      },
      "ca",
      caller.discordId,
      now,
    );
  }
  return {
    saved: true,
    changed: true,
    current: {
      personId: added.personId,
      name: added.name,
      jersey: added.jersey,
      kind: added.kind,
    },
  };
}

/**
 * Sync now for one team, the job Discord's Sync now button runs, by the same function and the same limits (a Captain,
 * an Alternate or a manager; a cooldown and a daily count). `status` is the feed's counts, read before the transaction.
 */
export function leagueAction(
  sql: Sql,
  caller: BenchCaller,
  now: number,
  input: Record<string, unknown>,
  sync: {
    core: Parameters<typeof syncNow>[0];
    status: Parameters<typeof syncNow>[3];
    zone: string;
  },
): BenchResult {
  if (input.action !== "sync-now")
    throw new GamedayRefusal("Unknown action.", "unknown-action");
  const { team, access } = open(sql, caller, input.team);
  const who = captainForTeam(caller, team, access);
  const done = refusing(() =>
    syncNow(sync.core, who, team, sync.status, sync.zone, now * 1000),
  );
  return { saved: true, changed: true, current: { syncedAt: done.syncedAt } };
}
