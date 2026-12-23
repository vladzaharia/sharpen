import type { ModuleId } from "../../../src/core/module-registry";
import type { syncOverview } from "../../office-home";

type SyncStatus = ReturnType<typeof syncOverview>["sources"][number];

/** A league change as the League page lists it: what this page needs of it. */
export type Change = { id: string | number; kind: string; field: string };
export type FailedPost = { id: string; teamId: string };

/** One thing on this page that waits for a person. */
export type Job<C extends Change = Change, P extends FailedPost = FailedPost> =
  | { kind: "rings-unknown" }
  | { kind: "unavailable"; module: ModuleId }
  | { kind: "sync"; source: SyncStatus; team?: string }
  | { kind: "game-post"; game: P }
  | { kind: "session-posts"; count: number }
  | { kind: "change"; change: C }
  | { kind: "changes"; count: number; more: boolean }
  | { kind: "requests"; count: number }
  | { kind: "rings"; count: number }
  | { kind: "no-teams" }
  | { kind: "no-sessions" }
  | { kind: "no-rinks" };

/** What is broken first, then what waits for an answer, then what was never set up. */
const RANKS: Job["kind"][] = [
  "rings-unknown",
  "unavailable",
  "sync",
  "game-post",
  "session-posts",
  "change",
  "changes",
  "requests",
  "rings",
  "no-teams",
  "no-sessions",
  "no-rinks",
];
const SETUP: Job["kind"][] = ["no-teams", "no-sessions", "no-rinks"];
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
        : job.kind === "change"
          ? `change ${job.change.id}`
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

export function officeJobs<C extends Change, P extends FailedPost>(from: {
  ringsUnknown: boolean;
  unavailable: readonly ModuleId[];
  syncs: readonly SyncStatus[];
  games: readonly P[];
  failedPanels: number;
  held: number;
  /** The changes themselves, once they are read. */
  changes?: readonly C[];
  requests: number;
  lowRings: number;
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
    ...(from.failedPanels
      ? [{ kind: "session-posts", count: from.failedPanels } as const]
      : []),
    ...shown.map((change) => ({ kind: "change", change }) as const),
    ...(rest
      ? [{ kind: "changes", count: rest, more: shown.length > 0 } as const]
      : []),
    ...(from.requests
      ? [{ kind: "requests", count: from.requests } as const]
      : []),
    ...(from.lowRings
      ? [{ kind: "rings", count: from.lowRings } as const]
      : []),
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

/** The page is named after what stands first on it. Nothing to fix is only said once all is read. */
export const weekTitle = (jobs: readonly Job[], reads: Reads) =>
  !jobs.length
    ? reads === "read"
      ? "Clean sheet"
      : "Front Office"
    : jobs.every((job) => SETUP.includes(job.kind))
      ? "To set up"
      : "To fix";

/** How many things wait: a row that stands for several counts for all of them. */
export const jobCount = (jobs: readonly Job[]) =>
  jobs.reduce((sum, job) => sum + (job.kind === "changes" ? job.count : 1), 0);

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
