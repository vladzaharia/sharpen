import { queryOptions } from "@tanstack/react-query";
import { useCallback, useContext } from "react";
import type {
  GamesSegment,
  IceSession,
  PlayerGame,
  PlayerGames,
  PlayerHome,
  PlayerIce,
  PlayerMe,
  PlayerProfile,
  PlayerRules,
  PlayerSchedule,
  PlayerSharpening,
  SharpeningOffer,
  SkipGame,
} from "../../../src/player/views";
import type { Duty } from "../../../src/team/duties";
import type { SubWindow } from "../../../src/team/player-prefs";
import { ApiError, get, post, workspaceKey } from "../../client";
import { read, readPart } from "../../offline/read";
import type { OnFilm } from "../../parts/season/film";
import { clockForRead, type ServerClock } from "../../session-clock";
import { useMutationPost } from "../../use-write";
import { ANSWER_WAITS, AnswersContext, waits } from "./answers";
import {
  keepGame,
  keepGoals,
  keepHeader,
  keepHome,
  keepIce,
  keepSchedule,
} from "./keep";

export type * from "../../../src/player/views";

/** Every read carries the session's CSRF token and the server it answered for. */
export type Read<T> = T & {
  csrf: string;
  guildId: string;
  serverClock?: ServerClock;
};

const csrfFor = new Map<string, string>();
const remember = <T extends { csrf: string; guildId: string }>(payload: T) => {
  csrfFor.set(payload.guildId, payload.csrf);
  return payload;
};

const root = (guild: string) => [...workspaceKey(guild), "player"] as const;

export const homeQuery = (guild: string) =>
  read({
    queryKey: [...root(guild), "home"],
    keep: keepHome,
    queryFn: (query) =>
      get<Read<PlayerHome>>("/api/player", { guild, signal: query.signal })
        .then(remember)
        .then(clockForRead(query)),
    refetchOnWindowFocus: "always",
  });

export type GamesParams = {
  team?: string;
  segment: GamesSegment;
  season?: string;
  /** Rally says so: its results count the team's games on film, not the reader's. */
  surface?: "gameday";
};
export const gamesQuery = (guild: string, params: GamesParams) =>
  queryOptions({
    queryKey: [...root(guild), "games", params],
    queryFn: (query) =>
      get<Read<PlayerGames> & OnFilm>("/api/player/games", {
        guild,
        signal: query.signal,
        values: { ...params },
      })
        .then(remember)
        .then(clockForRead(query)),
    refetchOnWindowFocus: "always",
  });

type AnsweredGoals = NonNullable<PlayerGames["goals"]>;
/** The season goals of one team. Who set one is not told in the apps. */
export type TeamGoals = Pick<
  PlayerGames,
  "gameDay" | "now" | "timeZone" | "seasons"
> & {
  goals?: Omit<AnsweredGoals, "goals"> & {
    goals: Omit<AnsweredGoals["goals"][number], "setBy" | "setAt">[];
  };
};
export const goalsQuery = (
  guild: string,
  { team, season }: { team: string; season?: string },
) =>
  read({
    queryKey: [...root(guild), "goals", team, season ?? ""],
    keep: keepGoals,
    queryFn: (query) =>
      get<Read<TeamGoals>>("/api/player/games", {
        guild,
        signal: query.signal,
        values: { segment: "goals", team, season },
      })
        .then(remember)
        .then(clockForRead(query)),
    refetchOnWindowFocus: "always",
  });

export const gameQuery = (guild: string, id: string) =>
  read({
    queryKey: [...root(guild), "game", id],
    keep: keepGame,
    queryFn: (query) =>
      get<Read<PlayerGame>>(`/api/player/games/${encodeURIComponent(id)}`, {
        guild,
        signal: query.signal,
      })
        .then(remember)
        .then(clockForRead(query)),
    refetchOnWindowFocus: "always",
  });

export const personQuery = (guild: string, id: string) =>
  queryOptions({
    queryKey: [...root(guild), "person", id],
    queryFn: ({ signal }) =>
      get<Read<PlayerProfile>>(
        `/api/player/players/${encodeURIComponent(id)}`,
        {
          guild,
          signal,
        },
      ).then(remember),
  });

const ownRead = (guild: string) =>
  readPart({
    keep: keepHeader,
    queryKey: [...root(guild), "me"],
    queryFn: (query) =>
      get<Read<PlayerMe>>("/api/player/me", { guild, signal: query.signal })
        .then(remember)
        .then(clockForRead(query)),
  });
export const meQuery = (guild: string) => ownRead(guild).whole;
/** What the header shows of it while the server has not answered. */
export const savedHeaderQuery = (guild: string) => ownRead(guild).saved;

export type ScheduleParams = {
  from?: string;
  to?: string;
  types?: string;
  arenas?: string;
};
export const scheduleQuery = (guild: string, params: ScheduleParams = {}) =>
  read({
    queryKey: [...root(guild), "schedule", params],
    keep: keepSchedule,
    // A different month reuses this mounted observer. Revalidate its grants
    // even if we visited it recently and it is still in the query cache.
    staleTime: 0,
    queryFn: (query) =>
      get<Read<PlayerSchedule>>("/api/player/schedule", {
        guild,
        signal: query.signal,
        values: { ...params },
      })
        .then(remember)
        .then(clockForRead(query)),
    refetchOnWindowFocus: "always",
  });

export const iceQuery = (
  guild: string,
  { from, to }: { from: string; to: string },
) =>
  read({
    queryKey: [...root(guild), "ice", { from, to }],
    keep: keepIce,
    staleTime: 0,
    queryFn: (query) =>
      get<Read<PlayerIce>>("/api/player/ice", {
        guild,
        signal: query.signal,
        values: { from, to },
      })
        .then(remember)
        .then(clockForRead(query)),
    refetchOnWindowFocus: "always",
    refetchOnMount: "always",
    retry: false,
  });

export const sharpeningQuery = (guild: string) =>
  queryOptions({
    queryKey: [...root(guild), "sharpening"],
    queryFn: (query) =>
      get<Read<PlayerSharpening>>("/api/player/sharpening", {
        guild,
        signal: query.signal,
      })
        .then(remember)
        .then(clockForRead(query)),
    refetchOnWindowFocus: "always",
  });

/** The rules that match the words typed, closest titles first; every rule when none are typed. */
export const rulesQuery = (guild: string, q: string) =>
  queryOptions({
    queryKey: [...root(guild), "rules", q],
    queryFn: ({ signal }) =>
      get<Read<PlayerRules>>("/api/player/rules", {
        guild,
        values: q ? { q } : undefined,
        signal,
      }).then(remember),
  });

/** Refetch everything the Player app shows after a write. */
export const playerKey = root;

export type AnswerStatus = "in" | "maybe" | "out";
export type Timing = "on_time" | "late" | "early" | "late_early";
export type AnswerSaved = {
  answer: {
    gameId: string;
    status: AnswerStatus;
    timing: Timing;
    note: string;
    version: number;
    waitlisted: number | null;
    changed: boolean;
  } | null;
  offer: SharpeningOffer | null;
};
export type IcePicked = {
  jersey?: true;
  going: boolean;
  goalies: number;
  mine: boolean;
  as: IceSession["as"];
};

type GameChange = {
  expectedFixture?: string;
  gameId: string;
  expectedVersion?: number | null;
  expectedStartsAt?: number;
};

/** What each action sends and answers, keyed by action name. */
export type Actions = {
  answer: {
    body: GameChange & {
      status: AnswerStatus;
      timing?: Timing;
      note?: string;
      confirmed?: boolean;
    };
    result: AnswerSaved;
  };
  "still-in": { body: GameChange; result: AnswerSaved };
  "running-late": {
    body: GameChange & { minutes?: number };
    result: AnswerSaved;
  };
  "on-time": { body: GameChange; result: AnswerSaved };
  note: {
    body: GameChange & { note: string; timing?: Timing };
    result: AnswerSaved;
  };
  "skip-games": {
    body: {
      gameIds: string[];
      teamId?: string;
      from?: string;
      to?: string;
      expected: Pick<SkipGame, "version" | "startsAt" | "published">[];
      confirmed?: true;
    };
    result: { skipped: number };
  };
  "cant-do-it": {
    body: { gameId: string; duty: string };
    result: { passed: true };
  };
  "take-duty": {
    body: { gameId: string; duty: string; version: number };
    result: { taken: true };
  };
  "event-answer": {
    body: {
      eventId: string;
      answer: AnswerStatus;
      expectedVersion?: number | null;
    };
    result: {
      answer: {
        eventId: string;
        status: AnswerStatus;
        version: number;
        changed: boolean;
      };
      counts: { in: number; maybe: number; out: number };
    };
  };
  "sub-reply": {
    body: { askId: string; reply: "accept" | "decline" };
    result: { state: "subbing" | "taken" | "closed" | "passed" };
  };
  "duty-opt-in": {
    body: { teamId: string; duty: Duty; on: boolean };
    result: { saved: true };
  };
  "settings-save": {
    body: {
      positions?: {
        kind: "skater" | "goalie";
        C?: number | null;
        W?: number | null;
        D?: number | null;
      };
      subRequests?: string;
      subPositions?: string[];
      subWindow?: SubWindow;
      reminders?: string;
      reviews?: boolean;
    };
    result: { saved: true };
  };
  "phone-save": { body: { phone: string }; result: { saved: true } };
  "league-claim": {
    body: { target: string };
    result: { claim: "linked" | "claimed" | "taken" | "contested" };
  };
  "league-not-me": { body: { target: string }; result: { dismissed: true } };
  "access-ask": { body: { teamId: string }; result: { asked: boolean } };
  appeal: {
    body: { id: string; expectedVersion: number };
    result: { saved: true };
  };
  register: {
    body: {
      name: string;
      number?: string;
      /** A team's id, or "custom" for Other / Independent. */
      teamId?: string;
      customTeam?: string;
      expectedMemberships: { id: string; numeral: string }[];
      hollow?: string | null;
      discordMessages?: boolean;
    };
    result: { saved: true };
  };
  reserve: {
    body: {
      sessionId: string;
      hollow: string;
      currentHollow?: string;
      changeConfirmed?: boolean;
    };
    result: {
      reserved: {
        sessionId: string;
        slot: number | null;
        hollow: string;
        at?: number | null;
      };
    };
  };
  "cancel-reservation": {
    body: { sessionId: string; slot?: number };
    result: { cancelled: { sessionId: string; slot: number } };
  };
  "request-hollow": {
    body: { hollow: string; note?: string };
    result: { requested: { hollow: string } };
  };
  "withdraw-request": {
    body: { hollow: string };
    result: { withdrawn: { hollow: string } };
  };
  "test-dm": { body: Record<string, never>; result: { sent: true } };
  "offer-decline": {
    body: { sessionId: string };
    result: { declined: { sessionId: string } };
  };
  "ice-pick": {
    body: {
      kind: string;
      monday: string;
      rinkId: string;
      key: string;
      going: boolean;
      as?: "skater" | "goalie";
      /** It has begun: the reader says that they went. */
      went?: boolean;
    };
    result: IcePicked;
  };
};
export type ActionName = keyof Actions;

/** The answer of one write. A refusal the page can act on is its own kind. */
export type Outcome<T> =
  | { ok: true; data: T }
  /** The answers moved since the page loaded: refetch and say so. */
  | { ok: false; kind: "changed"; message: string }
  /** Dropping out of a published lineup spot: ask, then send again with `confirmed: true`. */
  | { ok: false; kind: "confirm"; message: string }
  /** Said and kept: it goes out with the next signal. */
  | { ok: false; kind: "waits"; message: string }
  | {
      ok: false;
      kind: "failed";
      message: string;
      field?: string;
      status?: number;
    };

export const ANSWERS_CHANGED = "Answers changed.";

/** Submit an action for the open server and translate its domain refusals. */
export function useAct(guild: string) {
  const send = useMutationPost(
    "/api/player/action",
    guild,
    csrfFor.get(guild) ?? "",
  );
  const answers = useContext(AnswersContext);
  return useCallback(
    async <A extends ActionName>(
      key: string,
      action: A,
      body: Actions[A]["body"],
      feedbackScope: string,
    ): Promise<Outcome<Actions[A]["result"]>> => {
      try {
        if (waits(action)) {
          const said = { ...body, action } as Parameters<
            typeof answers.send
          >[0];
          const data = await answers.send(said);
          return data === undefined
            ? { ok: false, kind: "waits", message: ANSWER_WAITS[action] }
            : { ok: true, data: data as Actions[A]["result"] };
        }
        const data = await send<Actions[A]["result"]>(
          { ...body, action },
          key,
          feedbackScope,
        );
        return { ok: true, data };
      } catch (error) {
        // No answer came: the write says whether the signal or the server was gone.
        if (!(error instanceof ApiError))
          return {
            ok: false,
            kind: "failed",
            message:
              error instanceof TypeError
                ? error.message
                : "Couldn’t save that.",
          };
        if (error.field === "confirmed")
          return { ok: false, kind: "confirm", message: error.message };
        if (error.message === ANSWERS_CHANGED && !error.field)
          return { ok: false, kind: "changed", message: error.message };
        return {
          ok: false,
          kind: "failed",
          message: error.message,
          field: error.field,
          status: error.status,
        };
      }
    },
    [send, answers],
  );
}

/** Asked on the press: the teammate's Discord id is kept nowhere and every refusal is null. */
export const askToMessage = (guild: string, person: string) =>
  post<{ discordId: string | null }>(
    "/api/player/message",
    guild,
    csrfFor.get(guild) ?? "",
    { person },
  );
