import type {
  FeedRequest,
  FeedResponse,
  JobKind,
  PageKind,
  ParseContext,
  Scope,
  SyncBatch,
} from "./provider";
import { type SourceDescriptor, type SourceId, sourceOf } from "./sources";
import { SOURCE_RUNTIMES } from "./sources/runtimes";
import type { JobPayload } from "./sync";

/**
 * The runtime contract of a league source (design 2.3). The engine decides when and stores, sends, retries and
 * applies; the source says how: which jobs a need takes, the one request each job sends, what its response holds
 * and what a missing page means.
 */

export type BudgetClass = 0 | 1 | 2 | 3 | 4 | 5;

/** A team's confirmed league link, as a need carries it. */
export type SourceLink = {
  teamId: string;
  provider: string;
  leagueRef: string;
  seasonRef: string;
  leagueTeamRef: string;
};

/** What the engine asks of a source, in the engine's words. Planning's needs join when planning moves to the source. */
export type Need = { kind: "sync"; link: SourceLink };

export type PlanCtx = { scope: Scope };

/** One job a need takes. The engine names it with `jobId` and stores it with the link's payload. */
export type JobSpec = {
  kind: JobKind;
  /** Stable subject, no timing. */
  key: string;
  /** One request of a need that takes several. */
  part?: string;
  /** The page it reads; the engine holds back a page robots.txt disallows. */
  page: PageKind;
  cls: BudgetClass;
  /** What the job adds to the link's payload. */
  payload?: Partial<JobPayload>;
  /** Read for the whole league: charged to the source's ceiling, not the server's budget. */
  leagueWide?: true;
};

/** A stored job, as the source reads it. */
export type SourceJob = {
  id: string;
  kind: string;
  payload: JobPayload;
  /** The page the job was planned to read. */
  page: PageKind;
};

export type RequestCtx = { scope: Scope };

/** What one response holds. */
export type SourceResult = { batch: SyncBatch };

/** A file a person may upload that only this source's export matches. */
export type UploadTemplate = {
  id: string;
  detect(text: string): boolean;
  parse(text: string, ctx: ParseContext): SyncBatch;
};

export interface LeagueSource extends SourceDescriptor {
  /** The jobs a need takes; [] when the scope or a capability excludes it. */
  jobsFor(need: Need, ctx: PlanCtx): JobSpec[];
  /** The one request a job sends; null settles it as skipped. */
  request(job: SourceJob, ctx: RequestCtx): FeedRequest | null;
  /** The records in a 200 response. */
  parse(job: SourceJob, response: FeedResponse): SourceResult;
  /** Why a 404 or 410 settles the job as done, or null when it counts as a failure. */
  notFound(job: SourceJob): string | null;
  /** The KV prefix of pages staged per game until they compose one record. */
  staging?: { prefix: string };
  uploads?: readonly UploadTemplate[];
}

/** A job's id: `name:key[:when][:part]`. Only the engine builds ids. */
export const jobId = (
  name: string,
  key: string,
  when?: string,
  part?: string,
) => [name, key, ...(when ? [when] : []), ...(part ? [part] : [])].join(":");

const added = new Map<string, LeagueSource>();

/** The runtime of the source with that stored id; undefined for anything else (`upload`, an unknown value). */
export const leagueSource = (id: string): LeagueSource | undefined =>
  sourceOf(id) ? SOURCE_RUNTIMES[id as SourceId] : added.get(id);

/** Every source's runtime. */
export const leagueSources = (): LeagueSource[] => [
  ...Object.values(SOURCE_RUNTIMES),
  ...added.values(),
];

/** Adds a source after the registry, for a contract test; returns the call that removes it. */
export function registerSource(source: LeagueSource): () => void {
  if (leagueSource(source.id))
    throw new Error(`Source ${source.id} is registered.`);
  added.set(source.id, source);
  return () => added.delete(source.id);
}

/** The KV key of one game's staged pages under its source's prefix; null when the source stages nothing. */
export function stageKey(
  provider: string,
  leagueRef: string,
  gameRef: string,
): string | null {
  const prefix = leagueSource(provider)?.staging?.prefix;
  return prefix ? `${prefix}${provider}:${leagueRef}:${gameRef}` : null;
}
