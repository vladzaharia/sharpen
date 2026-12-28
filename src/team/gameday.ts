import { Temporal } from "@js-temporal/polyfill";
import { CA_ONLY } from "../copy";
import { InputError } from "../errors";
import { accountNames, namesOf, numbersOf, spellingsOf } from "../people/facts";
import {
  dismissedAnnouncements,
  type GameAnnouncement,
  gameAnnouncements,
} from "./announcements";
import { goaliesIn, lastGoalieOut, seated, shownAnswers } from "./availability";
import { contactLimits } from "./contact";
import { recountGame, todayIn } from "./discipline";
import { openWarningRows } from "./discipline-record";
import { gameDuties } from "./duties";
import {
  eligibility,
  gameApprovals,
  startMinimum,
  suspendedAmong,
} from "./eligibility";
import { openEligibility } from "./eligibility-open";
import { eventsWithAnswers } from "./event-answers";
import { gameEvents, type TeamEvent } from "./events";
import {
  leagueChanges,
  postView,
  resultView,
  suspendedPeople,
} from "./gameday-captain-view";
import { disciplineCounts, forfeitConsequence } from "./gameday-discipline";
import { goneGameTeam } from "./gone-games";
import { type GameMergedHandler, onGameMerged } from "./league/game-merged";
import { teamMembership } from "./league/matching";
import { type Meeting, meetingsOf } from "./meetings";
import { goalsOf, playedIn, storedGoals, topScorerFirst } from "./night-goals";
import { lastNudges, nudgeReach } from "./nudges";
import { penaltyView } from "./penalty-view";
import { playoffCounters } from "./playoff";
import { teamPlayerKinds } from "./positions";
import { restorable } from "./restorable";
import { resultSummary } from "./result";
import { seasonKey } from "./rules/resolve";
import { boundSets, ruleGroups, rulesReady } from "./rules/store";
import type { GoalAgainst, GoalRow } from "./scoring";
import { draftInsights } from "./smartmatch/insights";
import {
  fixtureHome,
  type MarkRow,
  opponentMark,
  teamMark,
  teamMarks,
} from "./team-marks";

const CALLED_OFF = ["cancelled", "postponed"];

import { filmView } from "./film";
import { leagueLinked } from "./league/active";
import { isSkaterSlot } from "./lineup-slots";
import { effectiveRank, type Rank, type RankRoles } from "./ranks";
import { scheduleRoom, type TeamRoom, teamRoom } from "./rink/room";
import {
  type LateChange,
  lateOccurrences,
  readRoster,
  slotKind,
  stagedChanges,
} from "./roster";
import { gameSettings } from "./settings";
import { honeTier, lineupSettings, wireOptions } from "./smartmatch/method";
import { markGameDirty } from "./smartmatch/store";
import { type GameLine, gameLines } from "./stats";
import { acceptedSpot } from "./sub-seat";
import { ROLL_CALL_BEFORE } from "./timing";
import { waitingFor } from "./waitlist";
import { watchOf } from "./watch";
import { teamMemberIds } from "./whos-in";

type Sql = Pick<SqlStorage, "exec">;

/**
 * Game Day contract (design 10.6), fixed from T22 on: later packages add
 * actions and fields, never rename or remove one.
 *
 * Routes (session cookie, same guild gate as /api/team/*):
 *   GET  /api/gameday/today        the current game of each team the caller is Captain or Alternate of
 *   GET  /api/gameday/game?id&since   one game, or {unchanged, revision, now, dismissedAnnouncements?} when `since` is current
 *   GET  /api/gameday/calendar?team&from&to    one team’s fixtures in a bounded range of inclusive club dates
 *   GET  /api/gameday/home?team    one team's Home: today's game, upcoming with standing, called off, played, attention (gameday-home.ts)
 *   GET  /api/gameday/players?team one team's players by position (gameday-home.ts)
 *   POST /api/gameday/action       one op: {opId (uuid), action, gameId, ...}
 *
 * Actions (all need Captain or Alternate of the game's team, read when applied):
 *   attendance-mark         {personId, status | null, expectedVersion | null, deviceAt?}
 *   attendance-confirm      {}
 *   attendance-all-showed   {noShow?: personId[] (at most 100)}
 *   mvp-set                 {personId | null, expectedVersion | null}
 *   availability-for        {personId, status: in | maybe | out, expectedVersion | null}   answer for a player (the Answer for button)
 *   lineup-method           {teamId, method?, lineupEnabled?, matchPositions?}   change the team's lineup choices
 *   roster-move             {from, to (a slot, `spare` or `scratch`), expectedRevision}      stage a move in the lineup
 *   roster-advice-seen      {evidenceVersion, expectedRevision}   a Captain or Alternate opened the sheet that offers a swap
 *   roster-rebuild          {expectedRevision | null}   regenerate the open places; null builds the first draft
 *   roster-publish          {expectedRevision, put?: {personId, to}}   Publish Lineup (a draft); `put` fills one open place first, in the same transaction
 *   roster-update           {expectedRevision, put?}    Update Lineup (a published lineup)
 *   alert-claim             {alertId}
 *   alert-apply             {alertId, slot, personId, revision}   Move In on a late out: the offer the device saw
 *   alert-add-spare         {alertId}                   late in: add as a spare
 *   alert-keep-off          {alertId}                   late in: keep off
 *   game-add                {teamId, kind?, date, time, pick?, minutes?, opponent? | opponentTeamId?, rink?, force?}   no gameId
 *   game-edit               {date?, time?, pick?, minutes?, opponent?, rink?, lockerRoom?, dressMinutes?, kind?, force?}
 *   game-cancel             {}
 *   game-restore            {}
 *   game-nudge              {}                          message the players who have not answered
 *   goals-set               {goals: [{scorerId | null, assistIds}], version}   who scored and helped, the whole list in order; `current` is the game's `nightGoals`
 *   result-enter            {goalsFor, goalsAgainst, decidedIn?, expected: {goalsFor, goalsAgainst, decidedIn} | null}   enter or edit the result; `current` is the snapshot's `result`; a score entered since `expected` is a conflict whose `current` is that result
 *   post-retry              {key?}                      send a failed post again (key defaults to the first failed one)
 *   league-decide           {id, decision: apply | keep, target?}   answer a league change (the snapshot's `leagueChanges`)
 *   susp-game-mark          {personId, state: served | not-served | league-decides, expectedVersion}   a suspended player's game
 *   susp-appeal             {teamId, id, date?, expectedVersion}   no gameId: record the appeal sent for a suspension
 * The game actions call the functions the dashboard's game forms call (`addGame`, `editGame`,
 * `cancelGame`, `restoreGame`) with the caller's rank on the game's team and the manager flag, so
 * the rules and refusals are the same and only a Captain or Alternate of that team, or a manager or
 * administrator, may: `date` is
 * YYYY-MM-DD and `time` HH:mm in the server's time zone, a time that does not exist or happens
 * twice (without `pick`) is a bad-input refusal carrying `field` (time, pick or force), and a game
 * that is over, cancelled or past its start refuses what its state forbids. They work on a game at
 * any time, not only on game day. game-add's `current` is {gameId}; game-nudge's is {queued, at,
 * quiet, season?} (`at` epoch seconds), and nudges no player twice for a start time. A refusal
 * from a game action adds `field` to {error, code} when the value that failed is known.
 * The lineup actions call the functions Discord's Lineup, Apply and Answer for buttons call, so
 * the rules, the Lineup changed and Answered for you notices (and their debounce, quiet hours and
 * season gate) and the card's revision are the same. They refuse with game-closed once the game
 * has started. A device sends every action through its one ordered queue: roster-rebuild,
 * roster-publish and roster-update only while online, after the changes queued before them.
 * `current` of a lineup action is {state, revision, staged} (publish adds `told`); an alert
 * action's is {alertId, claimedById, claimedBy} (an apply or add/keep adds `notice`, `told`, and
 * the lineup's). A lineup whose revision moved is a conflict, {current: {state, revision, staged},
 * by: name, at}; an answer whose version moved, `current` is the stored answer as in the
 * snapshot's `answers`. A saved availability-for's `current` is that answer plus
 * {rosterFrom, rosterRevision}: the lineup revisions it moved between (null without a lineup).
 * An answer to confirm again is not in the snapshot, so it is answered with expectedVersion null.
 * An alert already dealt with is a conflict
 * {current: {alertId, resolved, claimedById, claimedBy}, by: name | null, at}. A claim only
 * says who is on it: any Captain or Alternate may still act on the alert, and alert-claim
 * takes the claim over (Discord's Manage button does the same); it ends when the alert resolves.
 * `deviceAt` is epoch milliseconds (an integer), kept only from 48 h before to
 * 5 minutes after server time, otherwise ignored; it decides nothing.
 *
 * Results (HTTP 200):
 *   {saved: true, changed, current, revision}
 *     all-showed `current`: {marked, skipped: personId[], rows: [{personId, status, version}], confirmed}
 *     skipped = noShow ids that are not in the lineup; they are ignored, never a refusal
 *   {conflict: {current, by, at}, revision}   the stored value differs from the one the device saw
 * A replay of an opId answers what it first answered, a conflict included.
 *
 * Versions (attendance-mark, mvp-set): a mark or award with no row is sent with
 * `expectedVersion` null; the first write inserts the row at version 0 and every
 * change after it adds 1. A clear (status or personId null) keeps the row and
 * bumps its version. A write whose value is already stored is a no-op success
 * (`changed` false) even when its `expectedVersion` is stale; a stale version
 * with a different stored value is a conflict.
 * `conflict.current` is the stored row, the same shape as `current` in a saved
 * result: attendance {personId, status, source, by, at, deviceAt, sheetPlayed,
 * disagreement, version}; mvp {personId, by, at, version}. `by` is a name, `at`
 * is epoch seconds.
 *
 * Additions after T22 (fields only; nothing above changed):
 *   attendance rows, `conflict.current` and mark results carry `byId`: the
 *     Discord id that recorded the mark, or "league"; mvp carries `byId` too.
 *   `rollCall.byId`: the Discord id that confirmed roll call, or null.
 *   `mvpCandidates`: person ids who may be MVP (mvpCandidates below), the one list Discord and the app offer.
 *   `team.logo`: the team's logo URL (/team-logos/<id>.png), or null.
 *   `opponentLogo`: the opposing team’s logo, then its league logo, or null.
 *   `team.color` and `opponentColor`: configured label colours for crests.
 *   `cardUrl`: the Discord link to the game's card message, or null before it is posted.
 *   `time`: the start's HH:mm in the server's time zone; `minutes`: the length; `source`: manual or league.
 *   `nudgeable`: person ids a nudge would reach now (the caller's own included).
 *   today carries `teams: [{id, name, logo, color}]` (every team the caller may open: their Captain or
 *     Alternate teams, and for a manager or administrator every team) and `calledOff`: the
 *     upcoming cancelled or postponed games of their Captain or Alternate teams, soonest first (at most 10).
 *   Team access (GD1a): a Captain or Alternate opens their own teams; a manager or administrator
 *     opens any team that is not archived, one at a time, to read it (today, game, home, players) and
 *     to act on it, their own id recorded as the actor (owner decision, 2026-12-10). A manager is not
 *     made a Captain or Alternate: the game forms apply the dashboard's manager rules, discipline
 *     decisions a Captain's, and answering for a player needs the player on that team.
 *     Every read and action names its team and `gamedayTeam` checks it: a team the caller may not open and one
 *     that does not exist both answer 403 not-captain. A game id is no different: one that names no game and
 *     one of a team the caller may not open, gone or not, give the same 403 not-captain body (`unseenGame`).
 *     Only who may open the team learns that its game is gone (`missingGame`).
 *   today and game answers (unchanged ones too) carry
 *     `viewer: {discordId, personId | null}`, the signed-in person.
 *   A device keeps the `revision` of every result and ignores a poll answer
 *   older than it; it bases a write on the version of the last answer it got
 *   for that row, never on a guess.
 *
 * Refusals: {error: sentence for a person, code}. A client queue decides on `code`:
 *   not-captain     403  not, or no longer, Captain or Alternate of that team   keep and retry
 *   teams-off       403  Teams is off                                           keep and retry
 *   stale-page      403  CSRF or origin check failed (page out of date)         keep and retry after reload
 *   unknown-action  400  this server does not know the action                   keep until 48 h
 *   unknown-game    404  the caller's own team's game was archived or deleted (a merged game is followed to its survivor) drop
 *   game-closed     409  cancelled, postponed, archived, or more than 18 h ahead  drop
 *   bad-input       400  a value the action does not accept                     drop
 *   not-on-roster   409  the player is not on the game's team or lineup list     drop
 * A refusal is not stored: the same opId can be sent again and applies if it now may.
 *
 * Responses outside this contract (a plain {error}, no `code`; decide on the HTTP status):
 *   401  not signed in (no session)                       sign in again, keep the queue
 *   403  signed in but not in the Discord server          keep
 *   405  a method other than GET or POST for the route    drop
 *   503  Discord membership could not be verified         keep and retry
 * A POST whose origin or CSRF check fails, or whose Content-Type is not
 * application/json, is the 403 stale-page refusal above, before the body is read.
 * A JSON body that cannot be read is 400 bad-input.
 *
 * GD1b: the four actions above call the dashboard's functions (`retryGamePost`, `decideReview`,
 * `applyDisciplineAction`) as a Captain of the team (a manager acting for the team gets what a Captain
 * gets, no more) and are replayed by `opId` like the rest. Refusals are the existing ones: a post that is
 * still being tried is bad-input, a change already decided is bad-input "Already decided.", a mark or an appeal
 * on a suspension written meanwhile is bad-input "This game changed. Reload and try again." or "This suspension
 * changed. Reload and try again." (no version named). league-decide takes only a result or a game sheet change:
 * any other id or kind is bad-input "Change not found.". `current`: post-retry {gameId, key};
 * league-decide {reviewId, decision, gameId} (gameId is the game that stands: a merge drops this one);
 * susp-game-mark {gameId, personId, state, version}; susp-appeal {id, version, appealSentOn} with revision 0
 * (an appeal belongs to a suspension, not a game). Adding, editing, lifting and restoring a suspension, and
 * the dashboard's wider powers, stay with managers.
 * The game snapshot gains `post: {failed, reason, retryable}`, `leagueChanges: [{id, kind, what, league, ours,
 * choices: [{decision, label, target}]}]` and `people[].suspended` (an active suspension a Captain of the team
 * may know of; no more). `post` is the game's first post that stopped for good (reason in words, null unless
 * failed). `retryable` false (the game is called off) means show it as failed with no Try again: post-retry would
 * refuse. A failed post clears from `post` when a newer post of the game has been sent, when the game has ended,
 * or when a retry sends it. GD5: the alert is `post.failed`; show Try again only when
 * `post.retryable`. The game's revision moves when a post stops for good, when a post is sent, when a league sync
 * raises or closes a change, and when a suspension is written, changed or lifted. Game-specific
 * suspensions are in `people[].issues`. The passage of time alone does not move the revision.
 *   GET  /api/gameday/discipline?team   the team's open suspensions; per player the team's own games that can
 *     count (`matches`, empty for a suspension that arose on another of the caller's teams), `served` and
 *     `remaining` (the person's, across teams), `canMark` and `canAppeal` (gameday-captain.ts)
 *
 * Snapshot fields added by T24 (additive; none renamed): team.minDressed; roster.slots[].rankUsed
 * and vacatedBy (a person id: who left the place); roster.staged (players whose spot differs from
 * the published lineup); roster.published {at, by (name), slots: [{slot, personId}], open: slot[]}
 * or null while a draft; alerts[].claimedById, slot, personId (a late out: who left; a late in:
 * who waits) and suggest {slot, personId, revision} (the Move In offer, null for other kinds).
 * alerts[].claimedBy is the claimer's name.
 */
export const GAMEDAY_ACTIONS = [
  "attendance-mark",
  "attendance-confirm",
  "attendance-all-showed",
  "mvp-set",
  "availability-for",
  "roster-move",
  "roster-rebuild",
  "roster-publish",
  "roster-update",
  "roster-advice-seen",
  "alert-claim",
  "alert-apply",
  "alert-add-spare",
  "alert-keep-off",
  "game-add",
  "game-edit",
  "game-cancel",
  "game-restore",
  "game-nudge",
  "result-enter",
  "goals-set",
] as const;
export const ATTENDANCE = ["here", "late", "no_show", "excused"] as const;
export type Attendance = (typeof ATTENDANCE)[number];
/** A game with no post-game work left is no longer current 18 hours after its start (10.5). */
const CURRENT_SECONDS = 18 * 3600;
/** How far back to look for a game played today: past a long game's start and a day's length. */
const TODAY_LOOKBACK_SECONDS = 48 * 3600;
/** Ledger rows older than this are pruned by the team tick; the device drops its ops after 48 h. */
export const OP_AGE_MS = 7 * 86400_000;
const OP_ID = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
export const CA_REFUSAL = `${CA_ONLY}.`;
/** A device mark time is kept within this long before server time, and this long after it. */
const DEVICE_BEFORE_MS = 48 * 3600_000;
const DEVICE_AFTER_MS = 5 * 60_000;
/** How many merges an absorbed game id is followed through; the redirect rows age out with the ledger (7 days). */
const MAX_REDIRECTS = 5;

export const REFUSAL_STATUS = {
  "not-captain": 403,
  "teams-off": 403,
  "stale-page": 403,
  "unknown-game": 404,
  "game-closed": 409,
  "unknown-action": 400,
  "bad-input": 400,
  "not-on-roster": 409,
  /** A publish or an answer-for over issues the caller has not acknowledged: the body carries `issues` and `hash`. */
  issues: 409,
} as const;
export type RefusalCode = keyof typeof REFUSAL_STATUS;

/** A refusal a client queue can classify by `code` (see the contract above). */
export class GamedayRefusal extends InputError {
  code: RefusalCode;
  /** Sent with the refusal beside the sentence: for `issues`, what to show and the hash to send back. */
  detail?: object;
  constructor(
    message: string,
    code: RefusalCode,
    field?: string,
    detail?: object,
  ) {
    super(message, field);
    this.code = code;
    this.detail = detail;
  }
}

/** A domain refusal is a bad-input refusal that keeps the field the form shows it on. */
export function refusing<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof InputError && !(error instanceof GamedayRefusal))
      throw new GamedayRefusal(error.message, "bad-input", error.field);
    throw error;
  }
}

/** The verified caller, its rank read live when the op is applied. */
export type GamedayCaller = {
  discordId: string;
  rank: (teamId: string) => Rank | null;
  /** A manager or administrator: may open any team's Game Day, to read it and to act. */
  manager?: boolean;
};

/** Private film requires a team seat even while an administrator is helping run Game Day. */
export function coachingSeat(
  caller: Pick<GamedayCaller, "rank">,
  team: string,
) {
  const rank = caller.rank(team);
  return rank === "captain" || rank === "alternate";
}
function coachingTier(
  settings: ReturnType<typeof lineupSettings>,
  seat: boolean,
): { coaching?: false; hone?: "plus" | "training" } {
  return seat ? honeTier(settings) : { coaching: false as const };
}
function privateAudience(
  contact: string | undefined,
  seat: boolean,
  plus: boolean,
  room?: TeamRoom,
) {
  const stamp = plus && seat ? `film-${contact ?? "team"}` : contact;
  // A former member can still have manager access. Force a full snapshot
  // when that change or the end of ice closes sharing, even for an empty room.
  return room?.canReport ? `room-${stamp ?? "team"}` : stamp;
}

/** How the caller may open a team: through a seat, or as a manager acting without one. */
export type GamedayAccess = "captain" | "alternate" | "manager";

type TeamAccessRow = { id: string; archived_at: number | null };

function accessForTeam(
  caller: Pick<GamedayCaller, "rank" | "manager">,
  team: TeamAccessRow,
): GamedayAccess | null {
  if (team.archived_at !== null) return null;
  const rank = caller.rank(team.id);
  if (rank === "captain" || rank === "alternate") return rank;
  return caller.manager === true ? "manager" : null;
}

/**
 * The one access check of Game Day, for every read and every action: Captains and Alternates
 * of the team, and for a manager or administrator any team that exists and is not archived (the
 * switch lists the same). A manager is `"manager"`, never a seat: no rank is made up for them,
 * so each caller decides what a manager acting may do. Null when the caller may not open the team.
 */
export function gamedayAccess(
  sql: Sql,
  caller: Pick<GamedayCaller, "rank" | "manager">,
  teamId: unknown,
): GamedayAccess | null {
  if (typeof teamId !== "string") return null;
  const team = sql
    .exec<TeamAccessRow>(
      "SELECT id, archived_at FROM teams WHERE id = ?",
      teamId,
    )
    .toArray()[0];
  return team ? accessForTeam(caller, team) : null;
}

/** A manager acting for one team has its Captain's rank for this action only. */
export function captainForTeam(
  caller: GamedayCaller,
  teamId: string,
  access: GamedayAccess | null,
) {
  return {
    access: { manager: false },
    rank: (id: string) =>
      access === "manager" && id === teamId
        ? ("captain" as const)
        : caller.rank(id),
    actorId: caller.discordId,
  };
}

/**
 * The team a read or action names, or a refusal. A team the caller may not open and a team
 * that does not exist (or was not named) answer the same, so the answer says nothing about which.
 */
export function gamedayTeam(
  sql: Sql,
  caller: Pick<GamedayCaller, "rank" | "manager">,
  teamId: unknown,
): string {
  if (!gamedayAccess(sql, caller, teamId)) throw unseenGame();
  return teamId as string;
}

/**
 * The refusal for a game id that names no game and for one the caller may not open: the same body
 * and status either way, so an id cannot be probed for whether it exists.
 */
export const unseenGame = () => new GamedayRefusal(CA_REFUSAL, "not-captain");

type Game = {
  id: string;
  provider: string | null;
  league_ref: string | null;
  season_ref: string | null;
  local_date: string;
  team_id: string;
  status: string;
  starts_at: number;
  ends_at: number;
  archived_at: number | null;
  roll_call_confirmed_by: string | null;
  roll_call_confirmed_at: number | null;
  gameday_revision: number;
  rink: string;
  locker_room: string;
};

type AttendanceRow = {
  game_id: string;
  person_id: string;
  status: Attendance | null;
  source: "roll-call" | "confirm" | "game-sheet";
  recorded_by: string;
  recorded_at: number;
  device_at: number | null;
  sheet_played: number | null;
  disagreement: string | null;
  version: number;
};

type AwardRow = {
  person_id: string | null;
  set_by: string;
  set_at: number;
  version: number;
};

/** The stored value an op saw changed: kept, with who changed it and when (10.6). */
export type Conflict = { current: object; by: string | null; at: number };
export type OpResult =
  | { saved: true; changed: boolean; current: object | null; revision: number }
  | { conflict: Conflict; revision: number };

/** A Discord id's display name; `league` for a mark from the game sheet. */
function nameOf(sql: Sql, discordId: string | null): string | null {
  if (!discordId) return null;
  return byAccount(accountNames(sql, [discordId]), discordId);
}

const byAccount = (
  names: ReadonlyMap<string, string>,
  discordId: string | null,
) => (discordId === "league" ? "League" : (names.get(discordId ?? "") ?? null));

/** A person's display name by person id; null when there is none. */
export const personNameOf = (sql: Sql, personId: string): string | null =>
  spellingsOf(sql, [personId]).get(personId)?.[0] ?? null;

const findGame = (sql: Sql, id: string) =>
  sql.exec<Game>("SELECT * FROM games WHERE id = ?", id).toArray()[0];

export const revisionOf = (sql: Sql, gameId: string) =>
  sql
    .exec<{ gameday_revision: number }>(
      "SELECT gameday_revision FROM games WHERE id = ?",
      gameId,
    )
    .one().gameday_revision;

/** Moves a game's revision, for a change no trigger sees (a post that stopped, a league change raised or answered), so a device polling it reads the change. */
export const touchGame = (sql: Sql, gameId: string) =>
  sql.exec(
    "UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = ?",
    gameId,
  );

/** What an id names, following the redirect a merge left when the id was absorbed into another game: that game, or the team of one that was deleted. */
function follow(sql: Sql, gameId: unknown): { game?: Game; team?: string } {
  let id = gameId;
  for (let hop = 0; hop <= MAX_REDIRECTS && typeof id === "string"; hop += 1) {
    const game = findGame(sql, id);
    if (game) return { game, team: game.team_id };
    const team = goneGameTeam(sql, id);
    if (team) return { team };
    const moved = sql
      .exec<{ result: string }>(
        "SELECT result FROM gameday_ops WHERE id = ?",
        `redirect:${id}`,
      )
      .toArray()[0];
    id = moved ? (JSON.parse(moved.result) as { to: string }).to : null;
  }
  return {};
}

export const resolveGame = (sql: Sql, gameId: unknown): Game | undefined =>
  follow(sql, gameId).game;

/** The refusal for an id without a game of its own: gone, to who may open the team it was of; anybody else gets `unseenGame`. */
export const missingGame = (
  sql: Sql,
  caller: Pick<GamedayCaller, "rank" | "manager">,
  gameId: unknown,
) =>
  gamedayAccess(sql, caller, follow(sql, gameId).team)
    ? new GamedayRefusal("Game not found.", "unknown-game")
    : unseenGame();

/** The game an op is for, refused unless the caller is Captain or Alternate of its team right now and the game is on. */
export function opGame(
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  gameId: unknown,
): Game {
  const game = resolveGame(sql, gameId);
  if (!game) throw missingGame(sql, caller, gameId);
  gamedayTeam(sql, caller, game.team_id);
  if (game.status === "cancelled")
    throw new GamedayRefusal("Game cancelled.", "game-closed");
  if (game.status === "postponed")
    throw new GamedayRefusal("Game postponed.", "game-closed");
  if (game.archived_at)
    throw new GamedayRefusal("Game is closed.", "game-closed");
  if (game.starts_at > now + ROLL_CALL_BEFORE)
    throw new GamedayRefusal("Roll call opens on game day.", "game-closed");
  return game;
}

/** Everyone a game's roll call and MVP may name: the team, and anyone the game already lists (subs and guests). */
export function gamePeople(
  sql: Sql,
  game: Pick<Game, "id" | "team_id">,
): string[] {
  const ids = new Set(
    teamMembership(sql, game.team_id).map((member) => member.personId),
  );
  for (const row of sql
    .exec<{ person_id: string }>(
      `SELECT person_id FROM availability WHERE game_id = ?1
       UNION SELECT person_id FROM active_roster_slots WHERE game_id = ?1 AND person_id IS NOT NULL
       UNION SELECT person_id FROM attendance WHERE game_id = ?1`,
      game.id,
    )
    .toArray())
    ids.add(row.person_id);
  return [...ids];
}

function inGame(sql: Sql, game: Game, personId: unknown): string {
  if (typeof personId !== "string" || !gamePeople(sql, game).includes(personId))
    throw new GamedayRefusal(
      "That player is not on this team.",
      "not-on-roster",
    );
  return personId;
}

/** `expectedVersion`: the row version the device saw, null for no row yet. */
function expected(payload: Record<string, unknown>): number | null {
  const value = payload.expectedVersion;
  if (value === null) return null;
  if (typeof value === "number" && Number.isInteger(value) && value >= 0)
    return value;
  throw new GamedayRefusal("This request is out of date.", "bad-input");
}

const attendanceOf = (sql: Sql, gameId: string, personId: string) =>
  sql
    .exec<AttendanceRow>(
      "SELECT * FROM attendance WHERE game_id = ? AND person_id = ?",
      gameId,
      personId,
    )
    .toArray()[0] ?? null;

const attendanceView = (
  row: AttendanceRow,
  names: ReadonlyMap<string, string>,
) => ({
  personId: row.person_id,
  status: row.status,
  source: row.source,
  by: byAccount(names, row.recorded_by),
  byId: row.recorded_by,
  at: row.recorded_at,
  deviceAt: row.device_at,
  sheetPlayed: row.sheet_played,
  disagreement: row.disagreement,
  version: row.version,
});

const awardOf = (sql: Sql, gameId: string) =>
  sql
    .exec<AwardRow>(
      "SELECT person_id, set_by, set_at, version FROM game_awards WHERE game_id = ? AND award = 'mvp'",
      gameId,
    )
    .toArray()[0] ?? null;

const awardView = (sql: Sql, row: AwardRow) => ({
  personId: row.person_id,
  by: nameOf(sql, row.set_by),
  byId: row.set_by,
  at: row.set_at,
  version: row.version,
});

/** The finished card names the MVP: it edits in place. */
const redrawMvpPosts = (sql: Sql, gameId: string) =>
  void sql.exec(
    "UPDATE posts SET revision = revision + 1 WHERE module = 'team' AND id = ?",
    `game:${gameId}:card`,
  );

/** Writes one attendance mark (a clear keeps the row and moves its version). Returns whether anything changed. */
export function writeMark(
  sql: Sql,
  game: Pick<Game, "id" | "roll_call_confirmed_at">,
  personId: string,
  status: Attendance | null,
  source: AttendanceRow["source"],
  by: string,
  now: number,
  deviceAt: number | null,
) {
  const before = attendanceOf(sql, game.id, personId);
  if ((before?.status ?? null) === status) return false;
  sql.exec(
    `INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at, device_at, version)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0)
     ON CONFLICT (game_id, person_id) DO UPDATE SET
       status = excluded.status, source = excluded.source, recorded_by = excluded.recorded_by,
       recorded_at = excluded.recorded_at, device_at = excluded.device_at, version = attendance.version + 1`,
    game.id,
    personId,
    status,
    source,
    by,
    now,
    deviceAt,
  );
  markGameDirty(sql, game.id, now);
  // Somebody who turned out not to be there is not the MVP.
  if (
    (status === "no_show" || status === "excused") &&
    sql
      .exec(
        "UPDATE game_awards SET person_id = NULL, set_by = ?, set_at = ?, version = version + 1 WHERE game_id = ? AND award = 'mvp' AND person_id = ? RETURNING game_id",
        by,
        now,
        game.id,
        personId,
      )
      .toArray().length
  )
    redrawMvpPosts(sql, game.id);
  // After Confirm Attendance a mark still applies, and is logged on the game.
  if (game.roll_call_confirmed_at !== null)
    sql.exec(
      "INSERT INTO game_changes (game_id, at, source, field, before, after, actor_id) VALUES (?, ?, 'person', ?, ?, ?, ?)",
      game.id,
      now,
      `attendance:${personId}`,
      before?.status ?? null,
      status,
      by,
    );
  return true;
}

/** Marks already queued on older devices predate this optional acknowledgement. */
export type CheckedSuspension = {
  personId: string;
  game?: number;
  of?: number | null;
};

/** An eligibility change between a poll and a mark must not silently approve a new warning. */
function checkSuspensions(
  sql: Sql,
  gameId: string,
  ids: string[],
  checked: unknown,
) {
  if (checked === undefined) return;
  for (const id of suspendedAmong(sql, gameId, ids)) {
    const issue = eligibility(sql, gameId, id).find(
      (item) => item.kind === "suspended",
    );
    if (
      !Array.isArray(checked) ||
      !checked.some(
        (item) =>
          item?.personId === id &&
          item.game === issue?.game &&
          item.of === issue?.of,
      )
    )
      throw new GamedayRefusal(
        "Eligibility changed. Check attendance again.",
        "bad-input",
      );
  }
}

function markAttendance(
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const game = opGame(sql, caller, now, payload.gameId);
  const personId = inGame(sql, game, payload.personId);
  const status = payload.status;
  if (status !== null && !ATTENDANCE.includes(status as Attendance))
    throw new GamedayRefusal(
      "Choose Here, Late, No-show or Excused.",
      "bad-input",
    );
  const version = expected(payload);
  const deviceAt =
    typeof payload.deviceAt === "number" &&
    Number.isInteger(payload.deviceAt) &&
    payload.deviceAt >= now * 1000 - DEVICE_BEFORE_MS &&
    payload.deviceAt <= now * 1000 + DEVICE_AFTER_MS
      ? payload.deviceAt
      : null;
  const before = attendanceOf(sql, game.id, personId);
  const same = (before?.status ?? null) === status;
  if (!same && (before?.version ?? null) !== version && before)
    return {
      conflict: {
        current: attendanceView(
          before,
          accountNames(sql, [before.recorded_by]),
        ),
        by: nameOf(sql, before.recorded_by),
        at: before.recorded_at,
      },
      revision: game.gameday_revision,
    };
  if (!same && (status === "here" || status === "late"))
    checkSuspensions(sql, game.id, [personId], payload.checkedSuspensions);
  const changed =
    !same &&
    writeMark(
      sql,
      game,
      personId,
      status as Attendance | null,
      "roll-call",
      caller.discordId,
      now,
      deviceAt,
    );
  const after = attendanceOf(sql, game.id, personId);
  return {
    saved: true,
    changed,
    current: after
      ? attendanceView(after, accountNames(sql, [after.recorded_by]))
      : null,
    revision: revisionOf(sql, game.id),
  };
}

/** Sets `roll_call_confirmed_*` once; a later confirm changes nothing. */
function confirm(sql: Sql, game: Game, by: string, now: number) {
  if (game.roll_call_confirmed_at !== null) return false;
  sql.exec(
    "UPDATE games SET roll_call_confirmed_by = ?, roll_call_confirmed_at = ? WHERE id = ? AND roll_call_confirmed_at IS NULL",
    by,
    now,
    game.id,
  );
  return true;
}

const confirmedView = (sql: Sql, gameId: string) => {
  const game = findGame(sql, gameId) as Game;
  return {
    by: nameOf(sql, game.roll_call_confirmed_by),
    at: game.roll_call_confirmed_at,
  };
};

/** The lineup All Showed marks: the roster without Not playing, or the In answers while no roster exists. */
export function lineupPeople(sql: Sql, gameId: string): string[] {
  const roster = readRoster(sql, gameId);
  if (roster)
    return roster.slots.flatMap((s) =>
      s.personId && slotKind(s.slot) !== "scratch" ? [s.personId] : [],
    );
  // The card's seated players, in the order they first answered.
  return [...seated(sql, gameId)];
}

/** Who may be MVP, the one rule for Discord, the web and the app: those marked here or late, or the lineup while nobody is; never a no-show. */
export function mvpCandidates(sql: Sql, gameId: string): string[] {
  const marks = new Map(
    sql
      .exec<{ person_id: string; status: string | null }>(
        "SELECT person_id, status FROM attendance WHERE game_id = ?",
        gameId,
      )
      .toArray()
      .map((row) => [row.person_id, row.status]),
  );
  const attended = [...marks].flatMap(([id, status]) =>
    status === "here" || status === "late" ? [id] : [],
  );
  if (attended.length) return topScorerFirst(sql, gameId, attended);
  const lineup = lineupPeople(sql, gameId);
  const game = findGame(sql, gameId) as Game;
  // No lineup and no answers: the team and anyone the game lists.
  return topScorerFirst(
    sql,
    gameId,
    (lineup.length ? lineup : gamePeople(sql, game)).filter(
      (id) => marks.get(id) !== "no_show",
    ),
  );
}

/** Lineup players with no attendance mark: attendance is confirmed only once there are none (All Showed marks them). */
export function unmarkedLineup(sql: Sql, gameId: string): string[] {
  return lineupPeople(sql, gameId).filter(
    (id) => !attendanceOf(sql, gameId, id)?.status,
  );
}

function allShowed(
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const game = opGame(sql, caller, now, payload.gameId);
  const noShow = payload.noShow ?? [];
  if (
    !Array.isArray(noShow) ||
    noShow.some((id) => typeof id !== "string") ||
    noShow.length > 100
  )
    throw new GamedayRefusal("This request is out of date.", "bad-input");
  const lineup = lineupPeople(sql, game.id);
  // Someone who left the lineup since the device queued this is reported, not a reason to lose the rest.
  const skipped = [...new Set(noShow as string[])].filter(
    (id) => !lineup.includes(id),
  );
  // Only rows with no mark: a mark someone set is never overwritten.
  const missing = lineup.filter(
    (id) => !attendanceOf(sql, game.id, id)?.status,
  );
  checkSuspensions(
    sql,
    game.id,
    missing.filter((id) => !noShow.includes(id)),
    payload.checkedSuspensions,
  );
  let marked = 0;
  for (const personId of missing) {
    if (
      writeMark(
        sql,
        game,
        personId,
        noShow.includes(personId) ? "no_show" : "here",
        "confirm",
        caller.discordId,
        now,
        null,
      )
    )
      marked += 1;
  }
  const confirmed = confirm(sql, game, caller.discordId, now);
  return {
    saved: true,
    changed: marked > 0 || confirmed,
    current: {
      marked,
      skipped,
      rows: lineup.flatMap((personId) => {
        const row = attendanceOf(sql, game.id, personId);
        return row
          ? [{ personId, status: row.status, version: row.version }]
          : [];
      }),
      confirmed: confirmedView(sql, game.id),
    },
    revision: revisionOf(sql, game.id),
  };
}

function setMvp(
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const game = opGame(sql, caller, now, payload.gameId);
  const personId =
    payload.personId === null ? null : inGame(sql, game, payload.personId);
  if (personId !== null && !mvpCandidates(sql, game.id).includes(personId))
    throw new GamedayRefusal("Pick someone who played.", "bad-input");
  const version = expected(payload);
  const before = awardOf(sql, game.id);
  const same = (before?.person_id ?? null) === personId;
  if (!same && before && before.version !== version)
    return {
      conflict: {
        current: awardView(sql, before),
        by: nameOf(sql, before.set_by),
        at: before.set_at,
      },
      revision: game.gameday_revision,
    };
  if (!same)
    sql.exec(
      `INSERT INTO game_awards (game_id, award, person_id, set_by, set_at, version) VALUES (?, 'mvp', ?, ?, ?, 0)
       ON CONFLICT (game_id, award) DO UPDATE SET
         person_id = excluded.person_id, set_by = excluded.set_by, set_at = excluded.set_at, version = game_awards.version + 1`,
      game.id,
      personId,
      caller.discordId,
      now,
    );
  if (!same) redrawMvpPosts(sql, game.id);
  const after = awardOf(sql, game.id);
  return {
    saved: true,
    changed: !same,
    current: after ? awardView(sql, after) : null,
    revision: revisionOf(sql, game.id),
  };
}

/** The ledger key of an op: per caller, so one person's opId never answers another's. */
export function gamedayOpKey(
  discordId: string,
  payload: Record<string, unknown>,
) {
  if (typeof payload.opId !== "string" || !OP_ID.test(payload.opId))
    throw new GamedayRefusal("This request is out of date.", "bad-input");
  return `gameday:${discordId}:${payload.opId}`;
}

/**
 * Applies one op inside the caller's `runMutation` transaction. Rank is read
 * here, when the op is applied, not when the device queued it. A stale version
 * whose value differs returns a conflict as a value; a stale version whose
 * value is already stored succeeds as a no-op.
 */
export function applyGamedayOp(
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const result = applyOp(sql, caller, now, payload);
  // A mark or a confirmation can change what a suspended player has served (design 18.6).
  if ("changed" in result && result.changed && payload.action !== "mvp-set") {
    const game = resolveGame(sql, payload.gameId);
    if (game) {
      recountGame(sql, game.id, now);
      result.revision = revisionOf(sql, game.id);
    }
  }
  return result;
}

function applyOp(
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const action = payload.action;
  if (action === "attendance-mark")
    return markAttendance(sql, caller, now, payload);
  if (action === "attendance-all-showed")
    return allShowed(sql, caller, now, payload);
  if (action === "mvp-set") return setMvp(sql, caller, now, payload);
  if (action === "attendance-confirm") {
    const game = opGame(sql, caller, now, payload.gameId);
    if (unmarkedLineup(sql, game.id).length)
      throw new GamedayRefusal("Mark everyone first.", "bad-input");
    const changed = confirm(sql, game, caller.discordId, now);
    return {
      saved: true,
      changed,
      current: confirmedView(sql, game.id),
      revision: revisionOf(sql, game.id),
    };
  }
  throw new GamedayRefusal("Unknown action.", "unknown-action");
}

/** The ledger rows older than 7 days go, in one statement (the team tick). */
export function pruneGamedayOps(sql: Sql, nowMs: number) {
  sql.exec("DELETE FROM gameday_ops WHERE created_at < ?", nowMs - OP_AGE_MS);
}

/**
 * The replies kept for a repeated Discord delivery go after the same 7 days. That table has no age,
 * so it comes from the interaction id, which holds the time it was made.
 */
export function pruneInteractionReplies(sql: Sql, nowMs: number) {
  sql.exec(
    "DELETE FROM mutations WHERE id GLOB 'tm-int:[0-9]*' AND (CAST(substr(id, 8) AS INTEGER) >> 22) + 1420070400000 < ?",
    nowMs - OP_AGE_MS,
  );
}

const DAY_MS = 86400_000;

/**
 * One wake: the first day boundary after the oldest ledger row is due. The
 * prune at that boundary removes every row of that day, so there is at most one
 * wake a day however many ops are stored, and a later op never moves it earlier.
 * Reads storage only.
 */
export function gamedayWake(sql: Sql): number[] {
  const oldest = sql
    .exec<{ at: number | null }>(
      "SELECT MIN(created_at) AS at FROM gameday_ops",
    )
    .one().at;
  return oldest === null
    ? []
    : [(Math.floor((oldest + OP_AGE_MS) / DAY_MS) + 1) * DAY_MS];
}

/**
 * Account merge (T32): moves a person's attendance and MVP awards to another
 * person inside the caller's transaction. Where both have a row for the same
 * game the target's row stays; the dropped rows are returned so the merge can
 * record and restore them. An award is keyed by game, not person, so none drop.
 */
export function moveGamedayPerson(sql: Sql, from: string, to: string) {
  const attendance = sql
    .exec<AttendanceRow>(
      `SELECT * FROM attendance WHERE person_id = ?1
         AND game_id IN (SELECT game_id FROM attendance WHERE person_id = ?2)`,
      from,
      to,
    )
    .toArray();
  sql.exec(
    `DELETE FROM attendance WHERE person_id = ?1
       AND game_id IN (SELECT game_id FROM attendance WHERE person_id = ?2)`,
    from,
    to,
  );
  sql.exec("UPDATE attendance SET person_id = ? WHERE person_id = ?", to, from);
  sql.exec(
    "UPDATE game_awards SET person_id = ? WHERE person_id = ?",
    to,
    from,
  );
  return { attendance };
}

/** Where both games have a row, a real mark beats a cleared one whichever side it is on, then the higher version; a tie keeps the surviving game's. */
const moveMarks = (table: string, key: string, value: string) =>
  ((sql, from, to) => {
    sql.exec(
      `DELETE FROM ${table} WHERE game_id = ?1 AND EXISTS (
         SELECT 1 FROM ${table} f WHERE f.game_id = ?2 AND f.${key} = ${table}.${key}
           AND (((${table}.${value} IS NULL) AND (f.${value} IS NOT NULL))
             OR (((${table}.${value} IS NULL) = (f.${value} IS NULL)) AND f.version > ${table}.version)))`,
      to,
      from,
    );
    sql.exec(
      `UPDATE OR IGNORE ${table} SET game_id = ? WHERE game_id = ?`,
      to,
      from,
    );
    sql.exec(`DELETE FROM ${table} WHERE game_id = ?`, from);
  }) satisfies GameMergedHandler;
onGameMerged("attendance", moveMarks("attendance", "person_id", "status"), {
  tables: ["attendance"],
});
onGameMerged("game_awards", moveMarks("game_awards", "award", "person_id"), {
  tables: ["game_awards"],
});
// Ops a device still has queued for the absorbed id follow the game that survives, for as long as the ledger keeps rows (7 days).
onGameMerged("gameday_redirect", (sql, from, to) => {
  sql.exec(
    "UPDATE gameday_ops SET result = ? WHERE id LIKE 'redirect:%' AND result = ?",
    JSON.stringify({ to }),
    JSON.stringify({ to: from }),
  );
  sql.exec(
    "INSERT OR REPLACE INTO gameday_ops (id, result, created_at) VALUES (?, ?, ?)",
    `redirect:${from}`,
    JSON.stringify({ to }),
    Date.now(),
  );
});

/**
 * The teams the caller may open right now (the switch list): `seats` is the ones they are Captain or
 * Alternate of; `all` adds every team to a manager or administrator, archived teams left out.
 */
export function gamedayTeams(
  sql: Sql,
  caller: Pick<GamedayCaller, "rank" | "manager">,
  scope: "seats" | "all",
): string[] {
  return sql
    .exec<TeamAccessRow>("SELECT id, archived_at FROM teams ORDER BY name, id")
    .toArray()
    .filter((team) => {
      const access = accessForTeam(caller, team);
      return access !== null && (scope === "all" || access !== "manager");
    })
    .map((row) => row.id);
}

type AlertViewRow = {
  id: string;
  team_id: string;
  kind: string;
  game_id: string | null;
  detail: string;
  claimed_by: string | null;
  claimed_at: number | null;
};

const OPEN_ALERTS = `SELECT a.id, a.kind, a.team_id, a.game_id, a.detail, a.claimed_by, a.claimed_at
  FROM ca_alerts a LEFT JOIN games g ON g.id = a.game_id
  WHERE a.resolved_at IS NULL AND
    (a.kind NOT IN ('late-out', 'late-in', 'goalie-out') OR (g.status = 'scheduled' AND g.starts_at > ?1))`;

/** Match the current answer, never a replacement in the old slot. Only detection may issue a new offer. */
function openAlertViews(
  sql: Sql,
  rows: AlertViewRow[],
  roster?: ReturnType<typeof readRoster>,
) {
  const games = new Map<string, ReturnType<typeof lateOccurrences>>();
  const claimers = spellingsOf(
    sql,
    rows.flatMap((row) => (row.claimed_by ? [row.claimed_by] : [])),
  );
  return rows.flatMap((row) => {
    const detail = JSON.parse(row.detail) as {
      key?: string;
      suggest?: { slot: string; personId: string; revision: number };
    };
    if (
      row.kind === "goalie-out" &&
      (!row.game_id ||
        !lastGoalieOut(sql, { id: row.game_id, team_id: row.team_id }))
    )
      return [];
    let late: LateChange | undefined;
    let suggest = null;
    if (row.kind === "late-out" || row.kind === "late-in") {
      if (!row.game_id) return [];
      let game = games.get(row.game_id);
      if (!game) {
        const current =
          roster === undefined ? readRoster(sql, row.game_id) : roster;
        if (!current) return [];
        game = lateOccurrences(sql, current);
        games.set(row.game_id, game);
      }
      late = game.find(row.kind, detail.key);
      if (!late) return [];
      if (detail.suggest?.revision === game.revision) suggest = detail.suggest;
    }
    return [
      {
        id: row.id,
        kind: row.kind,
        gameId: row.game_id,
        claimedBy: claimers.get(row.claimed_by ?? "")?.[0] ?? null,
        claimedById: row.claimed_by,
        claimedAt: row.claimed_at,
        slot: late?.slot ?? null,
        personId: late?.personId ?? null,
        suggest,
      },
    ];
  });
}

/** The open alerts of a game. */
function alertViews(
  sql: Sql,
  gameId: string,
  roster: ReturnType<typeof readRoster>,
  now: number,
) {
  const rows = sql
    .exec<AlertViewRow>(
      `${OPEN_ALERTS} AND a.game_id = ?2 ORDER BY a.created_at, a.id`,
      now,
      gameId,
    )
    .toArray();
  return openAlertViews(sql, rows, roster).map(({ gameId, ...alert }) => alert);
}

/** A team's open alerts, including games that are not over. */
export function teamAlertViews(sql: Sql, teamId: string, now: number) {
  const rows = sql
    .exec<AlertViewRow>(
      `${OPEN_ALERTS} AND a.team_id = ?2
         AND (a.game_id IS NULL OR (g.archived_at IS NULL AND g.ends_at > ?1))
       ORDER BY a.created_at, a.id`,
      now,
      teamId,
    )
    .toArray();
  return openAlertViews(sql, rows);
}

type AnswerViewRow = {
  set_by: string;
  wait_seq: number | null;
  person_id: string;
  guest: number;
  status: string;
  timing: string;
  note: string;
  running_late_at: number | null;
  running_late_minutes: number | null;
  set_at: number;
  version: number;
};
const ANSWER_SQL = "SELECT a.* FROM availability a";
const answerView = (
  row: AnswerViewRow,
  names: ReadonlyMap<string, string>,
) => ({
  ...(row.wait_seq !== null ? { waiting: true } : {}),
  personId: row.person_id,
  status: row.status,
  timing: row.timing,
  note: row.note,
  runningLateAt: row.running_late_at,
  runningLateMinutes: row.running_late_minutes,
  by: names.get(row.set_by) ?? null,
  at: row.set_at,
  version: row.version,
});
/** One person's answer as the snapshot lists it (the `current` of availability-for); null when they have none. */
export function answerRowView(sql: Sql, gameId: string, personId: string) {
  const row = sql
    .exec<AnswerViewRow>(
      `${ANSWER_SQL} WHERE a.game_id = ? AND a.person_id = ?`,
      gameId,
      personId,
    )
    .toArray()[0];
  return row ? answerView(row, namesOf(sql, [row.set_by])) : null;
}

/** What the snapshot links to outside this module; the Workshop passes it in. */
export type GamedayLinks = {
  /** The opponent's league logo path, or null. */
  opponentLogo(game: Record<string, SqlStorageValue>): string | null;
  /** The Discord server id, for the game card's message link. */
  guildId: string | null;
  /** The server's Captain and Alternate roles, for the letters beside a player. */
  ranks?: RankRoles;
};

/** Games a player's recent form is read from. */
const RECENT_GAMES = 8;

/**
 * The team's last games before this one whose attendance was taken (roll call or game sheet), oldest first, and who
 * was there for each. A mark the sheet disputes counts only once resolved.
 */
function recentAttendance(
  sql: Sql,
  game: { id: string; team_id: string; starts_at: number },
  now: number,
) {
  const games = sql
    .exec<{ id: string; starts_at: number }>(
      `SELECT g.id, g.starts_at FROM games g WHERE g.team_id = ? AND g.id <> ? AND g.archived_at IS NULL
         AND g.kind <> 'practice' AND g.status NOT IN ('cancelled','postponed') AND g.starts_at < ? AND g.ends_at <= ?
         AND (g.roll_call_confirmed_at IS NOT NULL
           OR EXISTS (SELECT 1 FROM attendance a WHERE a.game_id = g.id AND a.source = 'game-sheet'))
       ORDER BY g.starts_at DESC, g.id LIMIT ?`,
      game.team_id,
      game.id,
      game.starts_at,
      now,
      RECENT_GAMES,
    )
    .toArray()
    .reverse();
  const there = new Set(
    sql
      .exec<{ game_id: string; person_id: string }>(
        `SELECT game_id, person_id FROM attendance WHERE status IN ('here','late')
           AND (disagreement IS NULL OR resolved_at IS NOT NULL) AND game_id IN (SELECT value FROM json_each(?))`,
        JSON.stringify(games.map((row) => row.id)),
      )
      .toArray()
      .map((row) => `${row.game_id} ${row.person_id}`),
  );
  return {
    startsAt: games.map((row) => row.starts_at),
    played: (personId: string) =>
      games.map((row) => there.has(`${row.id} ${personId}`)),
  };
}

/** The full Game Day state of one game, with the revision the poll compares. */
/** The warnings open on a game's team, to decide from the game page. */
function reviewViews(sql: Sql, today: string, teamId: string) {
  const rows = openWarningRows(sql, today, teamId);
  const names = namesOf(
    sql,
    rows.map((row) => row.person_id),
  );
  return rows.map((row) => ({
    id: row.id,
    personId: row.person_id,
    name: names.get(row.person_id) ?? "",
    minimum: row.minimum,
    openEnded: row.open_ended === 1,
    version: row.version,
  }));
}

export function gamedaySnapshot(
  sql: Sql,
  gameId: string,
  zone: string,
  now: number,
  links?: GamedayLinks,
  actorId?: string,
  seat = false,
  room = seat ? teamRoom(sql, gameId, now) : undefined,
) {
  const limited = contactLimits(sql, actorId);
  const game = sql
    .exec<
      Record<string, SqlStorageValue> &
        Game & {
          opponent_team_id: string | null;
          kind: string;
          home: number | null;
          dress_minutes: number | null;
        }
    >("SELECT * FROM games WHERE id = ?", gameId)
    .one();
  const marks = teamMarks(sql, [game.team_id, game.opponent_team_id]);
  const team = marks.get(game.team_id);
  const card = sql
    .exec<{ channel_id: string; message_id: string | null }>(
      "SELECT channel_id, message_id FROM posts WHERE id = ?",
      `game:${gameId}:card`,
    )
    .toArray()[0];
  const ids = gamePeople(sql, game);
  const suspended = suspendedPeople(sql, ids, game.team_id);
  const counters = playoffCounters(
    sql,
    game.team_id,
    ids,
    game.local_date,
    seasonKey(game),
  );
  const nudged = lastNudges(sql, gameId);
  const recent = recentAttendance(sql, game, now);
  const members = new Set(teamMemberIds(sql, game.team_id));
  const letterOf = (personId: string) => {
    if (!links?.ranks || !members.has(personId)) return null;
    const rank = effectiveRank(sql, links.ranks, personId, game.team_id);
    return rank === "captain" || rank === "alternate" ? rank : null;
  };
  const numbers = numbersOf(sql, ids, game.team_id);
  const names = namesOf(sql, ids);
  const people = ids
    .map(
      (id) =>
        sql
          .exec<{
            id: string;
            discord_id: string | null;
          }>(
            "SELECT people.id, profiles.discord_id FROM people LEFT JOIN profiles ON profiles.person_id = people.id WHERE people.id = ?",
            id,
          )
          .toArray()[0],
    )
    .filter((row) => row !== undefined)
    .map((row) => ({
      id: row.id,
      name: names.get(row.id) ?? "",
      number: numbers.get(row.id) ?? "",
      discordId: limited.people.has(row.id) ? null : row.discord_id,
      suspended: suspended.has(row.id),
      /** The letter the player wears on this team. */
      mark: letterOf(row.id),
      /** When the player was last nudged for this start time, epoch seconds. */
      nudgedAt: nudged.get(row.id) ?? null,
      /** Whether the player was at each of `recentGames`, in the same order. */
      played: recent.played(row.id),
      /** What the rulebook says about this player for this game (18.7); only the team's Captains, Alternates and managers read it. */
      issues: eligibility(sql, gameId, row.id),
      /** The playoff counter while the player is short of the season's minimum, or "exempt"; null otherwise (10.6). */
      playoff: counters?.get(row.id) ?? null,
      /** Three-penalty games and majors in the window, and the next three-penalty game's length; null with none (18.6). */
      discipline: disciplineCounts(
        sql,
        game,
        row.id,
        todayIn(now, zone).toString(),
      ),
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const roster = readRoster(sql, gameId);
  const settings = lineupSettings(sql, game.team_id);
  const stamp = privateAudience(
    limited.stamp,
    seat,
    settings.honePlusEnabled,
    room,
  );
  const options = wireOptions(settings.options);
  const playing = roster ? null : seated(sql, gameId);
  // A previous game's lineup retains its original format after a team changes settings.
  if (
    roster &&
    (game.starts_at <= now ||
      game.status === "final" ||
      game.status === "forfeit")
  ) {
    options.lineupEnabled = true;
    options.matchPositions = !roster.slots.some((s) => isSkaterSlot(s.slot));
  }
  const award = awardOf(sql, gameId);
  const start = Temporal.Instant.fromEpochMilliseconds(
    Number(game.starts_at) * 1000,
  ).toZonedDateTimeISO(zone);
  const attended = sql
    .exec<AttendanceRow>(
      "SELECT * FROM attendance WHERE game_id = ? ORDER BY person_id",
      gameId,
    )
    .toArray();
  const recorders = accountNames(
    sql,
    attended.map((row) => row.recorded_by),
  );
  const answered = sql
    .exec<AnswerViewRow>(
      `${ANSWER_SQL} WHERE a.game_id = ? AND a.reconfirm = 0 ORDER BY a.first_set_at, a.person_id`,
      gameId,
    )
    .toArray();
  const answerers = namesOf(
    sql,
    answered.map((row) => row.set_by),
  );
  return {
    id: game.id,
    teamId: game.team_id,
    events: eventsWithAnswers(sql, gameEvents(sql, game.team_id, game.id)).map(
      ({ event, counts }) => ({ ...event, counts }),
    ),
    announcements: gameAnnouncements(sql, game.team_id, game.id, { actorId }),
    ...(stamp && { audience: stamp }),
    team: team
      ? {
          ...team,
          ...coachingTier(settings, seat),
          minDressed: gameSettings(sql, game.team_id).min_dressed,
        }
      : null,
    opponent: game.opponent,
    ...opponentMark(game, marks, links?.opponentLogo),
    cardUrl:
      links?.guildId && card?.message_id
        ? `https://discord.com/channels/${links.guildId}/${card.channel_id}/${card.message_id}`
        : null,
    opponentTeamId: game.opponent_team_id,
    kind: game.kind,
    home: fixtureHome(game),
    status: game.status,
    startsAt: game.starts_at,
    endsAt: game.ends_at,
    /** The start's date in the server's time zone. */
    date: start.toPlainDate().toString(),
    time: game.local_time,
    minutes: Math.round((Number(game.ends_at) - game.starts_at) / 60),
    source: game.source,
    nudgeable: CALLED_OFF.includes(game.status)
      ? []
      : nudgeReach(sql, gameId, now, actorId),
    restorable: restorable({
      status: game.status,
      source: String(game.source),
      edited: JSON.parse(String(game.edited)) as string[],
    }),
    rink: game.rink,
    note: game.note,
    lockerRoom: game.locker_room,
    ...(room && { room }),
    ...(!room && { scheduleRoom: scheduleRoom(sql, gameId) }),
    ...(game.dress_minutes != null && { dressMinutes: game.dress_minutes }),
    jersey: game.jersey,
    result: resultView(sql, gameId),
    rollCall: {
      by: nameOf(sql, game.roll_call_confirmed_by),
      byId: game.roll_call_confirmed_by,
      at: game.roll_call_confirmed_at,
    },
    // Raw In answers include waitlisted and suspended players. Bulk marks do not.
    fallbackLineup: playing ? [...playing] : null,
    ...(playing && !options.lineupEnabled
      ? {
          fallbackGoalies: goaliesIn(
            sql,
            gameId,
            playing,
            teamPlayerKinds(sql, game.team_id),
          ),
        }
      : {}),
    mvpCandidates: mvpCandidates(sql, gameId),
    startMinimum: startMinimum(sql, gameId),
    /** The server's clock in seconds when this was read, for windows the screen shows. */
    now,
    people,
    /** Start times of the team's last games with attendance, up to eight, oldest first. */
    recentGames: recent.startsAt,
    // Only the team's Captains, Alternates and managers read a snapshot; players never get the method.
    ...options,
    ...(seat &&
      settings.options.honeEnabled &&
      roster &&
      game.starts_at > now && {
        draftInsights: draftInsights(sql, game.team_id, game.id, now),
      }),
    ...(seat &&
      settings.honePlusEnabled && {
        film: filmView(sql, game, now, ids, team?.jerseyColors),
      }),
    leagueLinked: leagueLinked(sql, game.team_id),
    /** The opponent's players to look out for, up to three; empty when there is nothing to show. */
    watch: watchOf(sql, game),
    roster: roster && {
      state: roster.state,
      revision: roster.revision,
      slots: roster.slots.map((s) => ({
        slot: s.slot,
        personId: s.personId,
        position: s.position,
        line: s.line,
        locked: s.locked,
        rankUsed: s.rankUsed,
        vacatedBy: s.vacatedBy,
      })),
      staged: stagedChanges(roster),
      published: roster.publishedSlots && {
        at: roster.publishedAt,
        by: roster.publishedBy && personNameOf(sql, roster.publishedBy),
        slots: roster.publishedSlots.flatMap((s) =>
          s.personId ? [{ slot: s.slot, personId: s.personId }] : [],
        ),
        open: roster.publishedOpen,
      },
    },
    answers: answered.map((row) => ({
      ...answerView(row, answerers),
      ...((limited.people.has(row.person_id) ||
        limited.people.has(row.set_by)) && { note: "" }),
      ...(row.guest && row.status === "in"
        ? { sub: acceptedSpot(sql, gameId, row.person_id) }
        : {}),
    })),
    attendance: attended.map((row) => attendanceView(row, recorders)),
    mvp: award && awardView(sql, award),
    alerts: alertViews(sql, gameId, roster, now),
    penalties: penaltyView(sql, gameId),
    post: (({ failed, reason, retryable }) => ({
      failed,
      reason,
      retryable,
    }))(postView(sql, game, now)),
    leagueChanges: leagueChanges(sql, gameId, now),
    reviews: reviewViews(sql, todayIn(now, zone).toString(), game.team_id),
    /** The days an Add suspension may start on, newest first: the same 15 the Discord form offers. */
    reviewDates: (() => {
      const today = todayIn(now, zone);
      return Array.from({ length: 15 }, (_, back) =>
        today.subtract({ days: back }).toString(),
      );
    })(),
    approvals: gameApprovals(sql, gameId),
    /** Whether the game belongs to a season, so an approval may cover the rest of it. */
    inSeason: game.season_ref != null,
    /** What a forfeit costs a Captain or Alternate, for the publish sheet; null with no season ladder. */
    forfeit: forfeitConsequence(sql, game),
    eligibility: (({ lineup, belowStart }) => ({
      lineup: lineup.flatMap((issue) =>
        issue.personId
          ? [
              {
                kind: issue.kind,
                personId: issue.personId,
                claimedBy: issue.claimedBy,
                ...(issue.game === undefined ? {} : { game: issue.game }),
                ...(issue.of === undefined ? {} : { of: issue.of }),
              },
            ]
          : [],
      ),
      belowStart,
    }))(openEligibility(sql, game, now)),
    revision: game.gameday_revision,
  };
}
/** Only the authorized single-game read needs the full headcount and score sheet.
 * A waiting or suspended In cannot fill a place on the announced lineup. */
function gameInformation(sql: Sql, game: Game) {
  const answers = shownAnswers(sql, game.id);
  const answered = new Set(answers.map((row) => row.person_id));
  return {
    seated: [...seated(sql, game.id)],
    maybe: answers.filter((row) => row.status === "maybe").length,
    out: answers.filter((row) => row.status === "out").length,
    noReply: teamMemberIds(sql, game.team_id).filter((id) => !answered.has(id))
      .length,
    waitlist: waitingFor(sql, game.id).length,
    duties: gameDuties(sql, game.id).length,
  };
}

export type GamedaySnapshot = Omit<
  ReturnType<typeof gamedaySnapshot>,
  | "events"
  | "announcements"
  | "lineupEnabled"
  | "matchPositions"
  | "honeEnabled"
> & {
  /** Absent on older offline copies, which always used positions. */
  lineupEnabled?: boolean;
  matchPositions?: boolean;
  honeEnabled?: boolean;
  events?: TeamEvent[];
  announcements?: GameAnnouncement[];
  information?: ReturnType<typeof gameInformation>;
  /** The last finals against the opponent of a game to come. */
  meetings?: Meeting[];
  goalRows?: GoalRow[];
  /** Theirs, without a name. */
  against?: GoalAgainst[];
  myLine?: GameLine;
  /** A finished game's scorers as said on the night. */
  nightGoals?: ReturnType<typeof nightGoalsView>;
};

/** `GET /api/gameday/game`: one game of a team the caller is Captain or Alternate of, or the game it was merged into; unchanged when the device's revision of that very game is current. */
export function gamedayGame(
  sql: Sql,
  caller: GamedayCaller,
  gameId: string,
  since: number | null,
  zone: string,
  now: number,
  links?: GamedayLinks,
  audience?: string,
):
  | GamedaySnapshot
  | {
      unchanged: true;
      revision: number;
      now: number;
      dismissedAnnouncements?: ReturnType<typeof dismissedAnnouncements>;
    }
  | null {
  const game = resolveGame(sql, gameId);
  if (!game) throw missingGame(sql, caller, gameId);
  gamedayTeam(sql, caller, game.team_id);
  if (game.archived_at !== null) return null;
  const room = caller.rank(game.team_id)
    ? teamRoom(sql, game.id, now)
    : undefined;
  if (
    game.id === gameId &&
    since !== null &&
    since === game.gameday_revision &&
    audience ===
      privateAudience(
        contactLimits(sql, caller.discordId).stamp,
        coachingSeat(caller, game.team_id),
        lineupSettings(sql, game.team_id).honePlusEnabled,
        room,
      )
  ) {
    const dismissed = dismissedAnnouncements(
      sql,
      game.team_id,
      game.id,
      caller.discordId,
    );
    return {
      unchanged: true,
      revision: game.gameday_revision,
      now,
      ...(dismissed.length && { dismissedAnnouncements: dismissed }),
    };
  }
  const snapshot = gamedaySnapshot(
    sql,
    game.id,
    zone,
    now,
    links,
    caller.discordId,
    coachingSeat(caller, game.team_id),
    room,
  );
  const information = gameInformation(sql, game);
  if (game.status !== "final" && game.status !== "forfeit")
    return {
      ...snapshot,
      information,
      ...(game.starts_at > now && { meetings: meetingsOf(sql, game) }),
    };

  const viewer = snapshot.people.find(
    (p) => p.discordId === caller.discordId,
  )?.id;
  const { goalRows, against } = resultSummary(sql, game.id, viewer);
  return {
    ...snapshot,
    information,
    goalRows,
    against,
    nightGoals: nightGoalsView(sql, game),
    myLine: viewer ? gameLines(sql, viewer, [game.id]).get(game.id) : undefined,
  };
}

/**
 * What Rally's Wrap-up reads about who scored: whether the list may be changed,
 * the list and its version, and who may be named. Never who wrote it.
 */
export function nightGoalsView(sql: Sql, game: Pick<Game, "id" | "team_id">) {
  const { league, goals } = goalsOf(sql, game.id);
  const score = sql
    .exec<{ goals_for: number | null; result_source: string | null }>(
      "SELECT goals_for, result_source FROM games WHERE id = ?",
      game.id,
    )
    .one();
  const played = playedIn(sql, game.id);
  return {
    from: league ? ("league" as const) : ("night" as const),
    open:
      !league && score.goals_for !== null && score.result_source !== "league",
    goals,
    version: storedGoals(sql, game.id).version,
    may: played.length ? played : gamePeople(sql, game),
  };
}

/** Candidates for unfinished wrap-up. A confirmed game only needs an MVP if someone can receive it. */
export const WRAP_UP_OPEN = `(g.roll_call_confirmed_at IS NULL OR NOT EXISTS (
  SELECT 1 FROM game_awards a WHERE a.game_id = g.id AND a.award = 'mvp' AND a.person_id IS NOT NULL))`;

export const needsWrapUp = (
  sql: Sql,
  game: { id: string; confirmed: number | null },
) => game.confirmed === null || mvpCandidates(sql, game.id).length > 0;

/**
 * The current game of a team (design 10.5): one that started in the last 18 hours with roll call
 * unconfirmed or no MVP; otherwise the next game today in the server's time zone; otherwise the
 * next upcoming game. `started` is the first case.
 */
function currentPick(sql: Sql, teamId: string, now: number, zone: string) {
  const started = sql
    .exec<{ id: string; starts_at: number; confirmed: number | null }>(
      `SELECT g.id, g.starts_at, g.roll_call_confirmed_at AS confirmed FROM games g WHERE g.team_id = ? AND g.archived_at IS NULL AND g.status NOT IN ('cancelled','postponed')
         AND g.starts_at <= ? AND g.starts_at > ?
         AND ${WRAP_UP_OPEN}
       ORDER BY g.starts_at DESC, g.id`,
      teamId,
      now,
      now - CURRENT_SECONDS,
    )
    .toArray()
    .find((game) => needsWrapUp(sql, game));
  if (started)
    return { id: started.id, startsAt: started.starts_at, started: true };
  const upcoming = sql
    .exec<{ id: string; starts_at: number }>(
      `SELECT id, starts_at FROM games WHERE team_id = ? AND archived_at IS NULL AND status NOT IN ('cancelled','postponed')
         AND starts_at > ? ORDER BY starts_at, id`,
      teamId,
      now,
    )
    .toArray();
  const today = dayOf(now, zone);
  const next =
    upcoming.find((g) => dayOf(g.starts_at, zone) === today) ?? upcoming[0];
  return next && { id: next.id, startsAt: next.starts_at, started: false };
}

const currentGame = (sql: Sql, teamId: string, now: number, zone: string) =>
  currentPick(sql, teamId, now, zone)?.id ?? null;

/**
 * A team's game for today, the one rule of Home and /today: the current game when it started
 * (it stays today's across midnight until roll call and MVP are done) or starts today; else the
 * last game that was played today, by the date it started or ended; else none.
 */
export function todaysGame(
  sql: Sql,
  teamId: string,
  now: number,
  zone: string,
): string | null {
  const pick = currentPick(sql, teamId, now, zone);
  const today = dayOf(now, zone);
  if (pick && (pick.started || dayOf(pick.startsAt, zone) === today))
    return pick.id;
  return (
    sql
      .exec<{ id: string; starts_at: number; ends_at: number }>(
        `SELECT id, starts_at, ends_at FROM games WHERE team_id = ? AND archived_at IS NULL AND status NOT IN ('cancelled','postponed')
           AND starts_at <= ? AND starts_at > ? ORDER BY starts_at DESC, id`,
        teamId,
        now,
        now - TODAY_LOOKBACK_SECONDS,
      )
      .toArray()
      .find(
        (g) =>
          dayOf(g.starts_at, zone) === today ||
          dayOf(g.ends_at, zone) === today,
      )?.id ?? null
  );
}

/** A moment's calendar date (YYYY-MM-DD) in the server's time zone: what "today" means everywhere in Game Day. */
export const dayOf = (seconds: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(seconds * 1000)
    .toZonedDateTimeISO(zone)
    .toPlainDate()
    .toString();

/** A team as the switch lists it: id, name and the logo path the logo route serves. */
export function teamRef(
  sql: Sql,
  id: string,
  caller: Pick<GamedayCaller, "rank">,
) {
  const team = sql
    .exec<MarkRow>(
      "SELECT id, name, logo_emoji_id, label_color, jerseys FROM teams WHERE id = ?",
      id,
    )
    .one();
  return {
    ...teamMark(team),
    ...coachingTier(lineupSettings(sql, id), coachingSeat(caller, id)),
  };
}

/** How many cancelled or postponed games Game Day lists for Restore. */
export const CALLED_OFF_LIMIT = 10;

/**
 * `GET /api/gameday/today`: the current games of the teams the caller is Captain or Alternate of, and
 * `teams`, every team the caller may open (a manager's include them all, to draw the team switch);
 * null when the caller may open none.
 */
export function gamedayToday(
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  zone: string,
  links?: GamedayLinks,
) {
  const openable = gamedayTeams(sql, caller, "all");
  if (!openable.length) return null;
  const teams = gamedayTeams(sql, caller, "seats");
  const games = teams
    .map((teamId) => currentGame(sql, teamId, now, zone))
    .filter((id) => id !== null)
    .map((id) =>
      gamedaySnapshot(sql, id, zone, now, links, caller.discordId, true),
    )
    .sort((a, b) => a.startsAt - b.startsAt || a.id.localeCompare(b.id));
  const calledOff = teams
    .flatMap((teamId) =>
      sql
        .exec<{ id: string }>(
          `SELECT id FROM games WHERE team_id = ? AND archived_at IS NULL AND status IN ('cancelled','postponed')
             AND starts_at > ? ORDER BY starts_at, id LIMIT ?`,
          teamId,
          now,
          CALLED_OFF_LIMIT,
        )
        .toArray(),
    )
    .map((row) =>
      gamedaySnapshot(sql, row.id, zone, now, links, caller.discordId, true),
    )
    .sort((a, b) => a.startsAt - b.startsAt || a.id.localeCompare(b.id))
    .slice(0, CALLED_OFF_LIMIT);
  return {
    now,
    date: dayOf(now, zone),
    games,
    calledOff,
    canPlanTrips: teams.length > 0,
    /** A rulebook is on, so Settings has one to open. */
    rules: rulesReady(sql) && ruleGroups(boundSets(sql)).length > 0,
    teams: openable.map((id) => teamRef(sql, id, caller)),
  };
}
