import { Temporal } from "@js-temporal/polyfill";
import { REQUEST_OUT_OF_DATE, RUNNING_LATE_GAME_DAY } from "../copy";
import type { Core } from "../core/module";
import { InputError } from "../errors";
import { fixtureKey } from "../mobile/model";
import {
  ANSWERS,
  type Answer,
  type Answerer,
  AnswersClosedError,
  answerOf,
  isLate,
  LATE_MINUTES,
  leavesEarly,
  type Timing,
} from "../team/availability";
import { type CardGame, GAME_SQL } from "../team/card";
import { queueTestDm } from "../team/dm-messages";
import {
  cantDoIt,
  type Duty,
  gameDuties,
  isDuty,
  saveDutyOptIns,
  takeDuty,
} from "../team/duties";
import { answerEvent, eventAnswerCounts } from "../team/event-answers";
import { skipGames } from "../team/my-games";
import {
  answerWithOffer,
  DROP_OUT_ASKED,
  dropOutSpot,
} from "../team/offer-store";
import { setPhone } from "../team/phone";
import {
  type SubWindow,
  savePlayerPrefs,
  setSubWindow,
} from "../team/player-prefs";
import { claimPlayer, dismissClaim } from "../team/players";
import { openSuggestions } from "../team/players-card";
import { askAccess } from "../team/players-discord";
import { positionsPerson, savePositions } from "../team/positions";
import type { RankRoles } from "../team/ranks";
import { saveReminderLevel } from "../team/reminders";
import { hasReviews, setReviews } from "../team/review-told";
import { reportRoom, teamRoom } from "../team/rink/room";
import { type Quiet, replyAsk } from "../team/sub-asks";
import {
  playerPlace,
  playerTeams,
  runningLateOpen,
  skipChoices,
} from "./games";
import type { SkipGame } from "./views";

/**
 * Every write the Player app makes, by action name. A Captain or Alternate
 * action is not here: those live in Game Day and Discord, and a name outside
 * this list is refused the same way for everyone.
 */
export const PLAYER_ACTIONS = [
  "answer",
  "still-in",
  "note",
  "running-late",
  "on-time",
  "skip-games",
  "cant-do-it",
  "take-duty",
  "sub-reply",
  "settings-save",
  "duty-opt-in",
  "phone-save",
  "reserve",
  "ice-pick",
  "cancel-reservation",
  "request-hollow",
  "withdraw-request",
  "offer-decline",
  "test-dm",
  "register",
  "appeal",
  "league-claim",
  "league-not-me",
  "access-ask",
  "event-answer",
  "report-room",
] as const;
export type PlayerActionName = (typeof PLAYER_ACTIONS)[number];

const TIMINGS: readonly Timing[] = ["on_time", "late", "early", "late_early"];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const POSITION_KEYS = [
  "positions",
  "dutyOptIns",
  "subRequests",
  "subPositions",
];

type ObservedAnswer = {
  expectedFixture?: string;
  expectedVersion?: number | null;
  expectedStartsAt?: number;
};

export type PlayerAction =
  | { action: "report-room"; gameId: string; room: string; revision: string }
  | (ObservedAnswer & {
      action: "answer";
      gameId: string;
      status: Answer;
      timing?: Timing;
      note?: string;
      confirmed: boolean;
    })
  | { action: "test-dm" }
  | (ObservedAnswer & { action: "still-in"; gameId: string })
  | (ObservedAnswer & {
      action: "note";
      gameId: string;
      note: string;
      timing?: Timing;
    })
  | (ObservedAnswer & {
      action: "running-late";
      gameId: string;
      minutes?: number;
    })
  | (ObservedAnswer & { action: "on-time"; gameId: string })
  | {
      action: "skip-games";
      gameIds?: string[];
      teamId?: string;
      confirmed?: true;
      expected?: Pick<SkipGame, "startsAt" | "version" | "published">[];
      from?: string;
      to?: string;
    }
  | { action: "cant-do-it"; gameId: string; duty: string }
  | { action: "take-duty"; gameId: string; duty: string; version: number }
  | { action: "sub-reply"; askId: string; reply: "accept" | "decline" }
  | {
      action: "settings-save";
      positions?: unknown;
      dutyOptIns?: { teamId: string; duties: string[] }[];
      subRequests?: unknown;
      subPositions?: unknown;
      subWindow?: SubWindow;
      reminders?: unknown;
      reviews?: boolean;
    }
  | { action: "duty-opt-in"; teamId: string; duty: Duty; on: boolean }
  | { action: "phone-save"; phone: string }
  | { action: "appeal"; id: string; expectedVersion: number }
  | { action: "league-claim"; target: string }
  | { action: "league-not-me"; target: string }
  | { action: "access-ask"; teamId: string }
  | {
      action: "event-answer";
      eventId: string;
      answer: Answer;
      expectedVersion?: number | null;
    }
  | {
      action: "reserve";
      sessionId: string;
      hollow: string;
      currentHollow?: string;
      changeConfirmed: boolean;
    }
  | {
      action: "ice-pick";
      kind: string;
      monday: string;
      rinkId: string;
      key: string;
      going: boolean;
      as?: "skater" | "goalie";
      /** "I went", said of a time that has begun. */
      went?: boolean;
    }
  | { action: "cancel-reservation"; sessionId: string; slot?: number }
  | { action: "request-hollow"; hollow: string; note: string }
  | { action: "withdraw-request"; hollow: string }
  | { action: "offer-decline"; sessionId: string }
  | {
      action: "register";
      name: string;
      number: string;
      /** A team's id, or "custom" for Other / Independent. */
      teamId: string;
      customTeam: string;
      /** The roster shown when this form was opened. Older clients omit it. */
      expectedMemberships?: { id: string; numeral: string }[];
      hollow: string | null;
      /** "Discord messages"; left out keeps what is saved. */
      discordMessages?: boolean;
    };

const text = (value: unknown, field: string, max = 200): string => {
  if (typeof value !== "string" || !value || value.length > max)
    throw new InputError(REQUEST_OUT_OF_DATE, field);
  return value;
};

function observedMemberships(raw: unknown) {
  if (raw === undefined) return undefined;
  const invalid = () =>
    new InputError(REQUEST_OUT_OF_DATE, "expectedMemberships");
  if (!Array.isArray(raw)) throw invalid();
  const seen = new Set<string>();
  return raw.map((item: unknown) => {
    if (
      !item ||
      typeof item !== "object" ||
      !("id" in item) ||
      !("numeral" in item)
    )
      throw invalid();
    const { id, numeral } = item;
    if (
      typeof id !== "string" ||
      !id.trim() ||
      seen.has(id) ||
      typeof numeral !== "string" ||
      !/^\d{0,2}$/.test(numeral)
    )
      throw invalid();
    seen.add(id);
    return { id, numeral };
  });
}

function observedAnswer(body: Record<string, unknown>): ObservedAnswer {
  const { expectedVersion, expectedStartsAt, expectedFixture } = body;
  if (
    expectedFixture !== undefined &&
    (typeof expectedFixture !== "string" ||
      !/^[0-9a-f]{32}$/.test(expectedFixture))
  )
    throw new InputError(REQUEST_OUT_OF_DATE, "expectedFixture");
  if (
    expectedVersion !== undefined &&
    expectedVersion !== null &&
    !(
      typeof expectedVersion === "number" &&
      Number.isSafeInteger(expectedVersion)
    )
  )
    throw new InputError(REQUEST_OUT_OF_DATE, "expectedVersion");
  if (
    expectedStartsAt !== undefined &&
    !(
      typeof expectedStartsAt === "number" &&
      Number.isSafeInteger(expectedStartsAt)
    )
  )
    throw new InputError(REQUEST_OUT_OF_DATE, "expectedStartsAt");
  return {
    ...(expectedVersion === undefined ? {} : { expectedVersion }),
    ...(expectedStartsAt === undefined ? {} : { expectedStartsAt }),
    ...(expectedFixture === undefined ? {} : { expectedFixture }),
  };
}

/** The actor and the server come from the session; the body names only the thing acted on. */
export function parsePlayerAction(body: Record<string, unknown>): PlayerAction {
  const action = body.action;
  if (
    typeof action !== "string" ||
    !(PLAYER_ACTIONS as readonly string[]).includes(action)
  )
    throw new InputError("Unknown action.");
  const name = action as PlayerActionName;
  switch (name) {
    case "answer": {
      if (!ANSWERS.includes(body.status as Answer))
        throw new InputError("Choose In, Maybe or Out.", "status");
      if (body.timing !== undefined && !TIMINGS.includes(body.timing as Timing))
        throw new InputError(REQUEST_OUT_OF_DATE, "timing");
      return {
        action: name,
        gameId: text(body.gameId, "gameId"),
        status: body.status as Answer,
        ...(body.timing === undefined ? {} : { timing: body.timing as Timing }),
        ...(body.note === undefined ? {} : { note: String(body.note) }),
        ...observedAnswer(body),
        confirmed: body.confirmed === true,
      } as PlayerAction;
    }
    case "running-late": {
      const minutes = body.minutes;
      if (
        minutes !== undefined &&
        !(LATE_MINUTES as readonly unknown[]).includes(minutes)
      )
        throw new InputError("Choose how late.", "minutes");
      return {
        action: name,
        gameId: text(body.gameId, "gameId"),
        ...(minutes === undefined ? {} : { minutes: minutes as number }),
        ...observedAnswer(body),
      };
    }
    case "on-time":
    case "still-in":
      return {
        action: name,
        gameId: text(body.gameId, "gameId"),
        ...observedAnswer(body),
      };
    case "note":
      if (body.timing !== undefined && !TIMINGS.includes(body.timing as Timing))
        throw new InputError(REQUEST_OUT_OF_DATE, "timing");
      return {
        action: name,
        gameId: text(body.gameId, "gameId"),
        note: typeof body.note === "string" ? body.note : "",
        ...(body.timing === undefined ? {} : { timing: body.timing as Timing }),
        ...observedAnswer(body),
      };
    case "skip-games": {
      const bad = () => new InputError("Choose the games to skip");
      const out: Extract<PlayerAction, { action: "skip-games" }> = {
        action: name,
      };
      const { gameIds, expected, from, to } = body;
      if (gameIds !== undefined) {
        if (
          !Array.isArray(gameIds) ||
          !gameIds.length ||
          gameIds.some((id) => typeof id !== "string" || !id) ||
          new Set(gameIds).size !== gameIds.length
        )
          throw bad();
        out.gameIds = gameIds;
      }
      if (!gameIds || from !== undefined || to !== undefined) {
        if (
          typeof from !== "string" ||
          !DATE.test(from) ||
          typeof to !== "string" ||
          !DATE.test(to) ||
          to < from
        )
          throw bad();
        try {
          Temporal.PlainDate.from(from);
          Temporal.PlainDate.from(to);
        } catch {
          throw bad();
        }
        out.from = from;
        out.to = to;
      }
      if (body.teamId !== undefined) out.teamId = text(body.teamId, "teamId");
      if (body.confirmed === true) out.confirmed = true;
      if (expected !== undefined) {
        if (
          !Array.isArray(expected) ||
          !out.gameIds ||
          expected.length !== out.gameIds.length
        )
          throw bad();
        out.expected = expected.map((item) => {
          if (
            !item ||
            !Number.isSafeInteger(item.startsAt) ||
            !(item.version === null || Number.isSafeInteger(item.version)) ||
            typeof item.published !== "boolean"
          )
            throw bad();
          return {
            startsAt: item.startsAt,
            version: item.version,
            published: item.published,
          };
        });
      }
      return out;
    }
    case "cant-do-it":
      return {
        action: name,
        gameId: text(body.gameId, "gameId"),
        duty: text(body.duty, "duty"),
      };
    case "take-duty":
      if (!Number.isSafeInteger(body.version))
        throw new InputError(REQUEST_OUT_OF_DATE, "version");
      return {
        action: name,
        gameId: text(body.gameId, "gameId"),
        duty: text(body.duty, "duty"),
        version: body.version as number,
      };
    case "sub-reply":
      if (body.reply !== "accept" && body.reply !== "decline")
        throw new InputError(REQUEST_OUT_OF_DATE, "reply");
      return {
        action: name,
        askId: text(body.askId, "askId"),
        reply: body.reply,
      };
    case "duty-opt-in":
      if (!isDuty(body.duty) || typeof body.on !== "boolean")
        throw new InputError("Choose a duty.");
      return {
        action: name,
        teamId: text(body.teamId, "teamId"),
        duty: body.duty,
        on: body.on,
      };
    case "settings-save": {
      const keys = [...POSITION_KEYS, "reminders", "reviews"].filter(
        (key) => body[key] !== undefined,
      );
      if (body.subWindow !== undefined) {
        const window = body.subWindow;
        if (
          keys.length ||
          !window ||
          typeof window !== "object" ||
          !("expectedVersion" in window) ||
          typeof window.expectedVersion !== "number" ||
          !("until" in window) ||
          (window.until !== null && typeof window.until !== "number")
        )
          throw new InputError(REQUEST_OUT_OF_DATE);
        return {
          action: name,
          subWindow: {
            expectedVersion: window.expectedVersion,
            until: window.until,
          },
        };
      }
      if (!keys.length) throw new InputError(REQUEST_OUT_OF_DATE);
      const optIns = body.dutyOptIns;
      if (
        optIns !== undefined &&
        (!Array.isArray(optIns) ||
          optIns.some(
            (row) =>
              !row ||
              typeof row.teamId !== "string" ||
              !Array.isArray(row.duties) ||
              row.duties.some((duty: unknown) => typeof duty !== "string"),
          ))
      )
        throw new InputError("Choose a duty.");
      return {
        action: name,
        ...(body.positions === undefined ? {} : { positions: body.positions }),
        ...(optIns === undefined
          ? {}
          : {
              dutyOptIns: (
                optIns as { teamId: string; duties: string[] }[]
              ).map((row) => ({ teamId: row.teamId, duties: row.duties })),
            }),
        ...(body.subRequests === undefined
          ? {}
          : { subRequests: body.subRequests }),
        ...(body.subPositions === undefined
          ? {}
          : { subPositions: body.subPositions }),
        ...(body.reminders === undefined ? {} : { reminders: body.reminders }),
        ...(typeof body.reviews === "boolean" ? { reviews: body.reviews } : {}),
      };
    }
    case "appeal":
      if (!Number.isInteger(body.expectedVersion))
        throw new InputError(REQUEST_OUT_OF_DATE, "expectedVersion");
      return {
        action: name,
        id: text(body.id, "id"),
        expectedVersion: body.expectedVersion as number,
      };
    case "league-claim":
    case "league-not-me":
      return { action: name, target: text(body.target, "target") };
    case "access-ask":
      return { action: name, teamId: text(body.teamId, "teamId") };
    case "report-room":
      return {
        action: name,
        gameId: text(body.gameId, "gameId"),
        room: text(body.room, "room"),
        revision: text(body.revision, "revision"),
      };
    case "event-answer":
      if (!ANSWERS.includes(body.answer as Answer))
        throw new InputError("Choose In, Maybe or Out.", "answer");
      if (
        body.expectedVersion !== undefined &&
        body.expectedVersion !== null &&
        !Number.isInteger(body.expectedVersion)
      )
        throw new InputError(REQUEST_OUT_OF_DATE, "expectedVersion");
      return {
        action: name,
        eventId: text(body.eventId, "eventId"),
        answer: body.answer as Answer,
        ...(body.expectedVersion === undefined
          ? {}
          : { expectedVersion: body.expectedVersion as number | null }),
      };
    case "phone-save":
      if (typeof body.phone !== "string")
        throw new InputError("Enter a valid phone number.", "phone");
      return { action: name, phone: body.phone };
    case "reserve":
      return {
        action: name,
        sessionId: text(body.sessionId, "sessionId"),
        hollow:
          typeof body.hollow === "string" && body.hollow
            ? body.hollow
            : (() => {
                throw new InputError("Choose a hollow.", "hollow");
              })(),
        ...(typeof body.currentHollow === "string" && body.currentHollow
          ? { currentHollow: body.currentHollow }
          : {}),
        changeConfirmed: body.changeConfirmed === true,
      };
    case "ice-pick": {
      if (typeof body.going !== "boolean")
        throw new InputError(REQUEST_OUT_OF_DATE, "going");
      if (body.as !== undefined && body.as !== "skater" && body.as !== "goalie")
        throw new InputError(REQUEST_OUT_OF_DATE, "as");
      if (body.went !== undefined && typeof body.went !== "boolean")
        throw new InputError(REQUEST_OUT_OF_DATE, "went");
      return {
        action: name,
        kind: text(body.kind, "kind"),
        monday: text(body.monday, "monday"),
        rinkId: text(body.rinkId, "rinkId"),
        key: text(body.key, "key"),
        going: body.going,
        ...(body.as === undefined ? {} : { as: body.as }),
        ...(body.went ? { went: true } : {}),
      };
    }
    case "cancel-reservation":
    case "request-hollow":
    case "withdraw-request":
      return parseSharpening(name, body);
    case "test-dm":
      return { action: name };
    case "offer-decline":
      return { action: name, sessionId: text(body.sessionId, "sessionId") };
    case "register": {
      // The values are the registration form's, checked by the one domain function that saves them.
      const word = (value: unknown) => (typeof value === "string" ? value : "");
      if (
        body.hollow !== undefined &&
        body.hollow !== null &&
        typeof body.hollow !== "string"
      )
        throw new InputError("Choose a valid hollow.", "hollow");
      return {
        action: name,
        name: word(body.name),
        number: word(body.number),
        teamId: word(body.teamId),
        customTeam: word(body.customTeam),
        expectedMemberships: observedMemberships(body.expectedMemberships),
        hollow:
          typeof body.hollow === "string" && body.hollow ? body.hollow : null,
        ...(typeof body.discordMessages === "boolean"
          ? { discordMessages: body.discordMessages }
          : {}),
      };
    }
  }
}

/** What the team-side actions need, read once by the Workshop for the session's actor. */
export type PlayerEnv = {
  /** The Workshop's core, for the notices an action queues. */
  core: Core;
  storage: DurableObjectStorage;
  actorId: string;
  actorName: string;
  /** The Discord roles the session carries. */
  actorRoles: string[];
  /** The server the DM is queued for. */
  guildId: string;
  personId: string;
  /** The actor's rank on a team; null when not on it. */
  rank: Answerer["rank"];
  onTeam: Answerer["onTeam"];
  roles: RankRoles;
  /** Undefined while the team module is off. */
  quiet: Quiet | undefined;
  /** The team module's refusal while it is off. */
  teamOff: string | null;
  now: number;
};

const notFound = () => new InputError("Game not found.");

const gameOf = (env: PlayerEnv, gameId: string): CardGame => {
  const game = env.storage.sql
    .exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, gameId)
    .toArray()[0];
  // A game on a team the player is not on does not exist for them.
  if (!game || !env.rank(game.team_id)) throw notFound();
  return game;
};

const answerer = (env: PlayerEnv): Answerer => ({
  personId: env.personId,
  rank: env.rank,
  onTeam: env.onTeam,
});

/** The Discord answer, for the web: the same lineup confirmation, domain call and card refresh. */
function answerGame(
  env: PlayerEnv,
  game: CardGame,
  change: ObservedAnswer & {
    status: Answer;
    late?: boolean;
    early?: boolean;
    lateMinutes?: number | null;
    note?: string;
    confirmed?: boolean;
  },
) {
  const sql = env.storage.sql;
  const { confirmed, expectedStartsAt, expectedFixture, ...input } = change;
  if (
    expectedFixture &&
    expectedFixture !==
      fixtureKey({
        id: game.id,
        teamId: game.team_id,
        opponent: game.opponent,
        startsAt: game.starts_at,
        endsAt: game.ends_at,
        place: playerPlace(game, teamRoom(sql, game.id, env.now)),
      })
  )
    throw new InputError("Answers changed.");
  // Moving the game does not change the answer version. Check the time inside
  // the mutation so an acknowledged reply still replays after another move.
  if (expectedStartsAt !== undefined && expectedStartsAt !== game.starts_at)
    throw new InputError("Answers changed.");
  if (dropOutSpot(sql, game.id, env.personId, input.status, confirmed))
    throw new InputError(DROP_OUT_ASKED, "confirmed");
  const result = answerWithOffer(env.storage, answerer(env), env.now, {
    gameId: game.id,
    ...input,
    source: "web",
  });
  const mine = answerOf(sql, game.id, env.personId);
  return {
    answer: mine && {
      gameId: game.id,
      status: mine.status,
      timing: mine.timing,
      note: mine.note,
      version: mine.version,
      waitlisted: result.waitlisted,
      changed: result.changed,
    },
    offer: result.offer,
  };
}

const localDate = (game: SkipGame) =>
  Temporal.Instant.fromEpochMilliseconds(game.startsAt * 1000)
    .toZonedDateTimeISO(game.timeZone)
    .toPlainDate()
    .toString();

/** Runs a team-side action inside the caller's transaction; reserve and ice-pick are the Workshop's. */
export function runPlayerAction(env: PlayerEnv, action: PlayerAction): object {
  const sql = env.storage.sql;
  switch (action.action) {
    case "report-room":
      if (env.teamOff) throw new InputError(env.teamOff);
      return {
        room: reportRoom(
          sql,
          action.gameId,
          env.personId,
          action.room,
          action.revision,
          env.now,
          env.actorRoles,
        ),
      };
    case "test-dm":
      queueTestDm(env.storage, env.actorId, env.guildId);
      return { sent: true };
    case "answer": {
      const timing = action.timing;
      return answerGame(env, gameOf(env, action.gameId), {
        status: action.status,
        ...(timing === undefined
          ? {}
          : { late: isLate(timing), early: leavesEarly(timing) }),
        ...(action.note === undefined ? {} : { note: action.note }),
        expectedVersion: action.expectedVersion,
        expectedStartsAt: action.expectedStartsAt,
        expectedFixture: action.expectedFixture,
        confirmed: action.confirmed,
      });
    }
    case "still-in": {
      const game = gameOf(env, action.gameId);
      // Keeps a Maybe a Maybe, as the reminder button does.
      const kept =
        answerOf(sql, game.id, env.personId)?.status === "maybe"
          ? "maybe"
          : "in";
      return answerGame(env, game, {
        status: kept,
        expectedVersion: action.expectedVersion,
        expectedStartsAt: action.expectedStartsAt,
        expectedFixture: action.expectedFixture,
      });
    }
    case "note": {
      const game = gameOf(env, action.gameId);
      const mine = answerOf(sql, game.id, env.personId);
      if (!mine) throw new InputError("Answer first", "gameId");
      return answerGame(env, game, {
        expectedVersion: action.expectedVersion,
        expectedStartsAt: action.expectedStartsAt,
        expectedFixture: action.expectedFixture,
        status: mine.status,
        note: action.note,
        ...(action.timing === undefined
          ? {}
          : { late: isLate(action.timing), early: leavesEarly(action.timing) }),
        confirmed: true,
      });
    }
    case "running-late": {
      const game = gameOf(env, action.gameId);
      if (answerOf(sql, game.id, env.personId)?.status !== "in")
        throw new InputError("Answer in first", "gameId");
      if (game.starts_at <= env.now || game.status !== "scheduled")
        throw new AnswersClosedError();
      if (!runningLateOpen(game, env.now))
        throw new InputError(RUNNING_LATE_GAME_DAY, "gameId");
      return answerGame(env, game, {
        expectedVersion: action.expectedVersion,
        expectedStartsAt: action.expectedStartsAt,
        expectedFixture: action.expectedFixture,
        status: "in",
        late: true,
        ...(action.minutes === undefined
          ? {}
          : { lateMinutes: action.minutes }),
      });
    }
    case "on-time": {
      const game = gameOf(env, action.gameId);
      if (answerOf(sql, game.id, env.personId)?.status !== "in")
        throw new InputError("Answer in first", "gameId");
      if (game.starts_at <= env.now || game.status !== "scheduled")
        throw new AnswersClosedError();
      if (!runningLateOpen(game, env.now))
        throw new InputError(RUNNING_LATE_GAME_DAY, "gameId");
      return answerGame(env, game, {
        expectedVersion: action.expectedVersion,
        expectedStartsAt: action.expectedStartsAt,
        expectedFixture: action.expectedFixture,
        status: "in",
        late: false,
        lateMinutes: null,
      });
    }
    case "skip-games": {
      const { sql } = env.storage;
      const teams = playerTeams({ sql, rank: env.rank }).filter(
        (team) => !action.teamId || team.id === action.teamId,
      );
      const choices = skipChoices(
        { sql, now: env.now, personId: env.personId },
        teams,
      ).filter((game) => {
        if (!action.from || !action.to) return true;
        const day = localDate(game);
        return day >= action.from && day <= action.to;
      });
      const byId = new Map(choices.map((game) => [game.id, game]));
      const ids = action.gameIds ?? [...byId.keys()];
      let published = false;
      for (const [index, id] of ids.entries()) {
        const game = byId.get(id);
        const seen = action.expected?.[index];
        if (
          !game ||
          (seen &&
            (game.version !== seen.version ||
              game.startsAt !== seen.startsAt ||
              game.published !== seen.published))
        )
          throw new InputError("Answers changed.");
        published ||= game.published;
      }
      if (published && !action.confirmed)
        throw new InputError(DROP_OUT_ASKED, "confirmed");
      const { skipped } = skipGames(
        sql,
        answerer(env),
        env.now,
        ids,
        "selection",
      );
      return { skipped };
    }
    case "cant-do-it": {
      const game = gameOf(env, action.gameId);
      const held = gameDuties(sql, game.id).some(
        (row) => row.duty === action.duty && row.personId === env.personId,
      );
      if (!held) throw notFound();
      cantDoIt(sql, env.personId, game.id, action.duty as never, env.now);
      return { passed: true };
    }
    case "take-duty": {
      const game = gameOf(env, action.gameId);
      takeDuty(
        sql,
        answerer(env),
        game.id,
        action.duty as Duty,
        action.version,
        env.now,
      );
      return { taken: true };
    }
    case "sub-reply": {
      if (!env.quiet) throw new InputError(env.teamOff ?? REQUEST_OUT_OF_DATE);
      return replyAsk(
        sql,
        action.askId,
        env.personId,
        action.reply,
        env.now,
        env.quiet,
      );
    }
    case "duty-opt-in":
      saveDutyOptIns(sql, env.personId, action.teamId, action, env.now);
      return { saved: true };
    case "settings-save": {
      if (action.subWindow) {
        if (env.teamOff) throw new InputError(env.teamOff);
        setSubWindow(sql, env.personId, env.now, action.subWindow);
      }
      if (action.positions !== undefined) {
        const person = positionsPerson(sql, {
          off: env.teamOff,
          actorId: env.actorId,
        });
        savePositions(sql, person, action.positions, "self", env.actorId);
      }
      for (const row of action.dutyOptIns ?? [])
        saveDutyOptIns(sql, env.personId, row.teamId, row.duties, env.now);
      if (action.subRequests !== undefined || action.subPositions !== undefined)
        savePlayerPrefs(sql, env.personId, {
          ...(action.subRequests === undefined
            ? {}
            : { subRequests: action.subRequests as never }),
          ...(action.subPositions === undefined
            ? {}
            : { subPositions: action.subPositions as never }),
        });
      if (action.reminders !== undefined)
        saveReminderLevel(sql, env.actorId, action.reminders);
      if (action.reviews !== undefined) {
        if (!hasReviews(sql, env.personId))
          throw new InputError(REQUEST_OUT_OF_DATE);
        setReviews(sql, env.personId, action.reviews);
      }
      return { saved: true };
    }
    case "event-answer": {
      const { answer, changed } = answerEvent(
        sql,
        answerer(env),
        action.eventId,
        action.answer,
        env.now,
        action.expectedVersion,
      );
      return {
        answer: {
          eventId: answer.eventId,
          status: answer.status,
          version: answer.version,
          changed,
        },
        counts: eventAnswerCounts(sql, action.eventId),
      };
    }
    case "phone-save":
      // The player's own number only: the person is the session's, never the body's.
      setPhone(sql, env.personId, env.personId, action.phone, env.now, {
        roles: env.roles,
      });
      return { saved: true };
    case "league-claim": {
      // Only a league player the session's own person is suggested for.
      if (!openSuggestions(sql, env.personId).includes(action.target))
        throw new InputError("This control is no longer available.");
      const result = claimPlayer(
        sql,
        env.personId,
        action.target,
        { id: env.actorId, roles: env.actorRoles },
        env.now,
      );
      return { claim: result };
    }
    case "league-not-me": {
      if (!openSuggestions(sql, env.personId).includes(action.target))
        throw new InputError("This control is no longer available.");
      dismissClaim(sql, env.personId, action.target, env.actorId);
      return { dismissed: true };
    }
    case "access-ask": {
      const { asked } = askAccess(
        env.core,
        env.personId,
        { id: env.actorId, name: env.actorName, roles: env.actorRoles },
        action.teamId,
      );
      return { asked };
    }
    default:
      throw new InputError("Unknown action.");
  }
}

// N-API sharpening: what a player does about sharpening besides reserving.
/** Run by the Workshop, which owns the sessions and requests; they share the module gate of Reserve. */
export const SHARPENING_ACTIONS: readonly string[] = [
  "cancel-reservation",
  "request-hollow",
  "withdraw-request",
];

function parseSharpening(
  name: "cancel-reservation" | "request-hollow" | "withdraw-request",
  body: Record<string, unknown>,
): PlayerAction {
  if (name === "cancel-reservation") {
    const slot = body.slot;
    if (
      slot !== undefined &&
      !(typeof slot === "number" && Number.isInteger(slot) && slot >= 1)
    )
      throw new InputError(REQUEST_OUT_OF_DATE, "slot");
    return {
      action: name,
      sessionId: text(body.sessionId, "sessionId"),
      ...(slot === undefined ? {} : { slot }),
    };
  }
  const hollow = text(body.hollow, "hollow");
  if (name === "withdraw-request") return { action: name, hollow };
  return {
    action: name,
    hollow,
    note: typeof body.note === "string" ? body.note : "",
  };
}
