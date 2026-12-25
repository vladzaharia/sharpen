import type { ModuleId } from "../../../src/core/module-registry";
import type { syncOverview } from "../../office-home";

type SyncStatus = ReturnType<typeof syncOverview>["sources"][number];

/** A league change as the League page lists it: what this page needs of it. */
export type Change = { id: string | number; kind: string; field: string };
export type FailedPost = { id: string; teamId: string };
/** An open suspension warning. */
export type Likely = {
  id: string;
  personId: string;
  teamId: string;
  name: string;
  offence: string;
  /** "2026-12-13". */
  date: string;
};

/** A played game nobody gave a score. */
export type Unscored = {
  id: string;
  teamId: string;
  opponent: string;
  startsAt: number;
};
/** A session whose own post did not go out. */
export type FailedSession = {
  id: string;
  startsAt: number;
  description: string;
};

/** One thing on this page that waits for a person. */
export type Job<C extends Change = Change, P extends FailedPost = FailedPost> =
  | { kind: "rings-unknown" }
  | { kind: "unavailable"; module: ModuleId }
  | { kind: "sync"; source: SyncStatus; team?: string }
  | { kind: "game-post"; game: P }
  | { kind: "booking-panel" }
  | { kind: "session-post"; session: FailedSession }
  | { kind: "change"; change: C }
  | { kind: "changes"; count: number; more: boolean }
  | { kind: "result"; games: readonly Unscored[] }
  | { kind: "no-channel"; team: { id: string; name: string } }
  | { kind: "likely"; warning: Likely }
  | { kind: "review"; names: readonly string[] }
  | {
      kind: "requests";
      count: number;
      names?: readonly string[];
      /** When the longest waiting of them asked, in milliseconds. */
      since?: number;
    }
  | { kind: "rings"; count: number }
  | { kind: "setup"; module: ModuleId; steps: number }
  | { kind: "no-teams" }
  | { kind: "no-sessions" }
  | { kind: "no-rinks" };

/** What is broken first, then what waits for an answer, then what was never set up. */
const RANKS: Job["kind"][] = [
  "rings-unknown",
  "unavailable",
  "sync",
  "game-post",
  "booking-panel",
  "session-post",
  "change",
  "changes",
  "result",
  "no-channel",
  "likely",
  "review",
  "requests",
  "rings",
  "setup",
  "no-teams",
  "no-sessions",
  "no-rinks",
];
const SETUP: Job["kind"][] = ["setup", "no-teams", "no-sessions", "no-rinks"];
const BROKEN = RANKS.slice(0, RANKS.indexOf("change"));

/** More changes than this stand on the League page, behind one row. */
export const CHANGES_SHOWN = 3;

export const jobId = (job: Job) =>
  job.kind === "unavailable"
    ? `unavailable ${job.module}`
    : job.kind === "sync"
      ? `sync ${job.source.id}`
      : job.kind === "game-post"
        ? `game ${job.game.id}`
        : job.kind === "setup"
          ? `setup ${job.module}`
          : job.kind === "change"
            ? `change ${job.change.id}`
            : job.kind === "session-post"
              ? `session ${job.session.id}`
              : job.kind === "no-channel"
                ? `channel ${job.team.id}`
                : job.kind === "likely"
                  ? `likely ${job.warning.id}`
                  : job.kind;

export const jobTone = (job: Job): "warning" | "error" =>
  BROKEN.includes(job.kind) ? "error" : "warning";

/** The team of a source in Sync history, whose id is the team and what was read. */
export function sourceTeam(id: string): string | undefined {
  try {
    const key: unknown = JSON.parse(id);
    return Array.isArray(key) && key.length === 2 && typeof key[0] === "string"
      ? key[0]
      : undefined;
  } catch {
    return undefined;
  }
}

/** A changed value can be answered here. Cancelling, merging or taking a player off is confirmed on the League page. */
export const answeredHere = (change: Change) =>
  change.kind === "edited" || change.kind === "result";

type Asked = { name: string; created_at: number };

/** The most the dashboard reads: a full page may have left some out. */
const ASKED_MOST = 200;

/** One row for all of them. Who asked is only said when all of them are here. */
function requestJobs(count: number, asked?: readonly Asked[]) {
  if (!asked?.length || asked.length >= ASKED_MOST)
    return count ? [{ kind: "requests", count } as const] : [];
  const waiting = [...asked].sort((a, b) => a.created_at - b.created_at);
  return [
    {
      kind: "requests",
      count: waiting.length,
      names: [...new Set(waiting.map((request) => request.name))],
      since: waiting[0]?.created_at,
    } as const,
  ];
}

export function officeJobs<C extends Change, P extends FailedPost>(from: {
  ringsUnknown: boolean;
  unavailable: readonly ModuleId[];
  syncs: readonly SyncStatus[];
  games: readonly P[];
  failedPanels: number;
  /** The sessions whose own post failed. */
  sessions?: readonly FailedSession[];
  unscored?: readonly Unscored[];
  /** Teams with a game coming up and nowhere to post it. */
  noChannel?: readonly { id: string; name: string }[];
  held: number;
  /** The changes themselves, once they are read. */
  changes?: readonly C[];
  likely?: readonly Likely[];
  /** The players a league suggestion is open for, once they are read. */
  review?: readonly string[];
  requests: number;
  /** The requests themselves, once they are read. */
  asked?: readonly Asked[];
  lowRings: number;
  /** Modules switched on after the first setup that have steps left. */
  unfinished?: readonly { module: ModuleId; steps: number }[];
  noTeams: boolean;
  noSessions: boolean;
  noRinks: boolean;
}): Job<C, P>[] {
  const shown = from.held ? (from.changes ?? []).slice(0, CHANGES_SHOWN) : [];
  const rest = Math.max(0, from.held - shown.length);
  const jobs: Job<C, P>[] = [
    ...(from.ringsUnknown ? [{ kind: "rings-unknown" } as const] : []),
    ...from.unavailable.map(
      (module) => ({ kind: "unavailable", module }) as const,
    ),
    ...from.syncs
      .filter((source) => source.status === "Failed")
      .map(
        (source) =>
          ({ kind: "sync", source, team: sourceTeam(source.id) }) as const,
      ),
    ...from.games.map((game) => ({ kind: "game-post", game }) as const),
    ...(from.failedPanels ? [{ kind: "booking-panel" } as const] : []),
    ...(from.sessions ?? []).map(
      (session) => ({ kind: "session-post", session }) as const,
    ),
    ...shown.map((change) => ({ kind: "change", change }) as const),
    ...(rest
      ? [{ kind: "changes", count: rest, more: shown.length > 0 } as const]
      : []),
    ...(from.unscored?.length
      ? [{ kind: "result", games: from.unscored } as const]
      : []),
    ...(from.noChannel ?? []).map(
      (team) => ({ kind: "no-channel", team }) as const,
    ),
    ...(from.likely ?? []).map(
      (warning) => ({ kind: "likely", warning }) as const,
    ),
    ...(from.review?.length
      ? [{ kind: "review", names: from.review } as const]
      : []),
    ...requestJobs(from.requests, from.asked),
    ...(from.lowRings
      ? [{ kind: "rings", count: from.lowRings } as const]
      : []),
    ...(from.unfinished ?? []).map(
      (left) => ({ kind: "setup", ...left }) as const,
    ),
    ...(from.noTeams ? [{ kind: "no-teams" } as const] : []),
    ...(from.noSessions ? [{ kind: "no-sessions" } as const] : []),
    ...(from.noRinks ? [{ kind: "no-rinks" } as const] : []),
  ];
  return jobs.sort((a, b) => RANKS.indexOf(a.kind) - RANKS.indexOf(b.kind));
}

/** Whether every read the page needs has answered. */
export type Reads = "read" | "reading" | "lost";

/** A read that is `false` is not this person's and is not waited for. */
export function readsOf(
  reads: readonly (false | { isPending: boolean; isError: boolean })[],
): Reads {
  const mine = reads.filter((read) => read !== false);
  return mine.some((read) => read.isPending)
    ? "reading"
    : mine.some((read) => read.isError)
      ? "lost"
      : "read";
}

/** Whether all that waits is the setting up of a new server. */
const settingUp = (jobs: readonly Job[]) =>
  jobs.every((job) => SETUP.includes(job.kind));
/** "7 to fix" beside the page's name, as its menu says it. Nothing to fix is only said once all is read. */
export const weekFact = (jobs: readonly Job[], reads: Reads) =>
  jobs.length
    ? `${jobCount(jobs)} to ${settingUp(jobs) ? "set up" : "fix"}`
    : reads === "read"
      ? "Nothing to fix"
      : undefined;

/** How many rows wait, which is what the list beside the number shows. */
export const jobCount = (jobs: readonly Job[]) => jobs.length;

/** The week's group. Without a team it still holds the sessions of someone who sharpens. */
export function weekGroup(
  team: boolean,
  teams: number | undefined,
  sharpening: boolean,
) {
  const games = team && teams !== 0;
  return {
    games,
    shown: games || sharpening,
    none: games ? "No games this week" : "No sessions this week",
  };
}

/** A game by its team and who it plays. A practice plays nobody. */
export const gameName = (team: string | undefined, opponent: string) =>
  opponent ? `${team ?? "Game"} vs ${opponent}` : `${team ?? "Team"} practice`;
