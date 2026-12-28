import type { PenaltyClass } from "../evaluate";
import type {
  FeedRequest,
  FeedResponse,
  LeagueSheetRecord,
  ParseContext,
  Scope,
  SyncBatch,
} from "./provider";
import type { SourceDescriptor } from "./sources";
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

/** One game of a link's season, as a need names it. */
export type GameRef = {
  id: string;
  /** The league's own id for it, when planning has read it. */
  ref?: string;
  /** Set when planning has read the game's times; a need that needs none leaves them out. */
  startsAt?: number;
  endsAt?: number;
};

/** What a finished game still lacks: its score, or one page of its sheet. */
export type PostPart = "score" | "summary" | "scoresheet" | "team-stats";

/**
 * What the engine asks of a source, in the engine's words: the engine decides when (`plan.ts`), the source which jobs.
 * A source switches on `kind` exhaustively, so a new need is a type error until it answers it.
 */
export type Need =
  /** The season's import (no `probe`), or the check for the season `probe` after it (1 to 3). */
  | { kind: "season"; link: SourceLink; probe?: number }
  /** The schedule: the season's daily or pre-game check; `upcoming` when games are still to come. */
  | {
      kind: "schedule";
      link: SourceLink;
      window: "rolling" | "season";
      upcoming: boolean;
    }
  /**
   * One round after a game ends (`h3`, `h12`, ...): the engine says which parts are still missing, the source which
   * jobs read them. A job's id carries the round, so a round is read once.
   */
  | {
      kind: "post";
      link: SourceLink;
      game: GameRef;
      round: string;
      missing: PostPart[];
    }
  | { kind: "roster"; link: SourceLink }
  | { kind: "logo"; link: SourceLink; teamRef: string; file: string }
  | { kind: "preview"; link: SourceLink; game: GameRef }
  /**
   * The sheet of a game played before the link: `round` is `backfill`. The source says which pages it reads.
   */
  | { kind: "sheet"; link: SourceLink; game: GameRef; round: string }
  /**
   * The league's list of suspensions, read for the whole league: `link` is one team of it (`leagueTeamRef` empty) with
   * the league's newest season. `run` is the first read, the daily one or the one an early warning asks for; `round`
   * names it in the payload; `page` (from 1) is the page of the list, when the source lists in pages.
   */
  | {
      kind: "suspensions";
      link: SourceLink;
      run: "first" | "daily" | "warning";
      round: string;
      page: number;
    }
  /** The league's published rulebook file, read for the whole league: `link` is one team of it (`leagueTeamRef` empty) and `url` the file the league's current rules were read from. */
  | { kind: "rules"; link: SourceLink; url: string }
  /**
   * The weekly read of one division of the link's season: `divisionRef` is the league's own label for it (as its teams
   * store it) and `week` names the week (the Monday's date). The source says which pages it takes; the engine sets
   * `divisionRef` and `week` in the job's payload and decides when a division is read.
   */
  | { kind: "division"; link: SourceLink; divisionRef: string; week: string }
  /**
   * Sync now, or with `again` a person's Check again on one finished game: the source's jobs re-read the game's sheet
   * pages that `missing` names, and `round` (`again-<date>`) names them, so each runs once a game a day.
   */
  | {
      kind: "sync";
      link: SourceLink;
      again?: { game: GameRef; round: string; missing: PostPart[] };
    };

export type PlanCtx = { scope: Scope };

/** One job a need takes. The engine names it with `jobId` and stores it with the link's payload. */
export type JobSpec = {
  kind: string;
  /** Stable subject, no timing. */
  key: string;
  /** One request of a need that takes several. */
  part?: string;
  cls: BudgetClass;
  /** What the job adds to the link's payload. */
  payload?: Partial<JobPayload>;
  /** A protected request: the day's reserve counts it until its job exists. */
  reserve?: true;
};

/** What a source declares of its seasons: how many after the current one it asks for, and their order. */
export type SeasonRule = {
  /** How many seasons after a link's the engine probes for (1 to this). */
  probes: number;
  /** A season's place in the source's order; a season after another has a larger one. */
  order(seasonRef: string): number;
  /** The reference a particular probe would read, so a deleted season can be skipped. */
  target?(seasonRef: string, probe: number): string;
};

/** A stored job, as the source reads it. */
export type SourceJob = {
  id: string;
  kind: string;
  payload: JobPayload;
};

/** The page a job reads, as `pageOf` names it. */
export type JobPage = {
  /** The engine holds back a page robots.txt disallows, and counts a page's failures together. */
  page: string;
  /** Read for the whole league: charged to the source's ceiling, not the server's budget. */
  leagueWide: boolean;
};

export type RequestCtx = {
  scope: Scope;
  guildId: string;
  /** The link's stored secret, decrypted (a private calendar's URL); null when it holds none. */
  secret(): Promise<string | null>;
  /** A stable name for a link under this server's key, never the link; null without a key. */
  linkName?(url: string): Promise<string | null>;
};

export type ParseCtx = {
  /** The link the job was planned for, with the zone its local times are read in. */
  link: SourceLink & { zone: string; teamName?: string };
  /** The pages staged for one game under the source's prefix. */
  stage: { get<T>(gameRef: string): T | undefined };
};

/** What one response holds. */
export type SourceResult = {
  /** Labels observed alongside a successful read. They never create seasons. */
  seasonNames?: Record<string, string>;
  /** The records to apply; absent when the response holds nothing to write, which settles the job. */
  batch?: SyncBatch;
  /** Follow-up jobs the response asks for (its next pages). */
  next?: JobSpec[];
  /** What the response says about the link itself. */
  link?: { zone?: string };
};

/** A file a person may upload that only this source's export matches. */
export type UploadTemplate = {
  id: string;
  detect(text: string): boolean;
  parse(text: string, ctx: ParseContext): SyncBatch;
};

/** What the feed knows of a source's pages: the kinds a request may name, which of them each scope allows, and the paths the source never fetches. */
export type FeedRules = {
  /** Every page kind a request may name. */
  kinds: readonly string[];
  /** The kinds a server at schedule scope may fetch. */
  schedule: readonly string[];
  /** Read for the whole source: charged to its ceiling, not the server's budget. */
  leagueWide: readonly string[];
  /** Pages that can be unpublished. A 404 or 410 is shared for the requested TTL. */
  cacheMissing?: readonly string[];
  /** The minimum time between reads of each page, including explicit refreshes. */
  minimumAgeMs?: Readonly<Record<string, number>>;
  /** Paths and URLs that are never fetched, whatever robots.txt says. */
  neverFetched(url: string): boolean;
  /** Full-scope pages by path, so a request cannot claim schedule scope for them. */
  fullPage?(path: string): string | null;
  /** One path per kind, to report what robots.txt disallows. */
  samples: Readonly<Record<string, string>>;
};

/**
 * A source's game sheet (design 2.4): the pages it delivers per game, staged under its prefix until they make one
 * record. The engine stores what `stage` returns, applies what `compose` makes and never reads a staged value.
 */
export type SheetCapability = {
  /** The KV prefix of the pages staged per game until they compose one record. */
  prefix: string;
  /**
   * Stages one delivered page. `staged` is the value stored for the game (`{}` before its first page) and `sides`
   * the league refs of the two sides as far as they are known. Throws when the page did not parse whole, which fails
   * the job and stages nothing. `ask` names the pages (job parts) to fetch again now, for every game that shares the sheet.
   */
  stage(input: {
    staged: unknown;
    page: string;
    body: string;
    round: string;
    sides: { home: string; away: string };
  }): { staged: unknown; ask: string[] };
  /** The sheet the staged pages make: its sections say what arrived and `complete` whether every section the source declares did. */
  compose(gameRef: string, staged: unknown): LeagueSheetRecord;
  /**
   * Which pages of the sheet are in: the summary (goals, penalties), the scoresheet (who dressed) and the team stats.
   * Absent: the sections say it, and a league that never publishes who dressed overrides it.
   */
  have?(record: LeagueSheetRecord): Record<Exclude<PostPart, "score">, boolean>;
  /**
   * Migration hook: brings a sheet held for review before sections existed (a `league_review` row of kind `sheet` or
   * `penalties` saved with the old `pages` shape) to today's record. Not part of what a new source must model: it
   * can be removed once no open row has the old shape (a migration rewriting them, or every one decided or closed).
   * Never throws; a value it does not understand revives with no sections.
   */
  revive(stored: object): LeagueSheetRecord;
};

/** What a pasted link names: the one place a league reference is written is here, from the source. */
export type LinkTarget = {
  leagueRef: string;
  seasonRef: string;
  leagueTeamRef: string;
};

/** What a source that fetches a link a person supplies must pass before anything is sent (design 5.4). */
export interface LinkGuard {
  /** The stored form of a pasted link and its host, or the code it was refused with. Syntax and host rules only; no lookup. */
  check(
    input: unknown,
    deny?: readonly string[],
  ): { ok: true; url: string; host: string } | { ok: false; code: string };
  /** One request with its lookups, redirects and limits guarded; throws when refused. `allowPath` is the host's robots rule for a redirect's path. */
  fetch(
    url: string,
    init: RequestInit,
    hooks?: {
      allowPath?: (path: string) => boolean;
      /** Asked before each redirect hop after the first request; false stops the read. */
      hop?: () => boolean;
      /** The request is the host's robots.txt. */
      robots?: boolean;
      /** Host names an operator refuses, with their subdomains. */
      deny?: readonly string[];
    },
  ): Promise<Response>;
  /** Whether a body is what the source reads. */
  content(contentType: string | null, bytes: Uint8Array): boolean;
}

export type DirectoryTeam = {
  name: string;
  leagueTeamRef: string;
  seasonRef: string;
  logoFile?: string;
};
export interface LeagueSource extends SourceDescriptor {
  feed: FeedRules;
  directory?: {
    request: FeedRequest;
    parse(html: string): DirectoryTeam[];
  };
  /** Present on a source whose links a person supplies: the rules every request to them goes through. */
  guard?: LinkGuard;
  /** The league team a pasted link (or a season and league team given by reference) names, with its league reference; null when it names none. No fetch. */
  identify?(
    input: string | { seasonRef: string; leagueTeamRef: string },
  ): LinkTarget | null;
  /** Absent: the source has no seasons to probe for after a link's. */
  seasons?: SeasonRule;
  /** The jobs a need takes; [] when the scope or a capability excludes it. */
  jobsFor(need: Need, ctx: PlanCtx): JobSpec[];
  /** The page a job reads and whether it is read for the whole league. */
  pageOf(job: Pick<SourceJob, "kind" | "payload">): JobPage;
  /** The one request a job sends; null settles it as skipped. */
  request(job: SourceJob, ctx: RequestCtx): Promise<FeedRequest | null>;
  /** What a 200 response holds. */
  parse(job: SourceJob, response: FeedResponse, ctx: ParseCtx): SourceResult;
  /** Why a 404 or 410 settles the job as done, or null when it counts as a failure. Asked before a game sheet is staged: a reason skips staging. */
  notFound(job: SourceJob): string | null;
  /** Absent: the source has no game sheets, and nothing is staged or applied for it. */
  sheet?: SheetCapability;
  uploads?: readonly UploadTemplate[];
  /**
   * Absent: the source has no division pages. Present: it declares `divisionStats`, takes a `division` need with one job
   * whose first response names `division` in its batch (and `next` jobs for further pages), and keeps to its feed rules.
   */
  divisionStats?: true;
  /** The page of a division read that holds one team's results. Absent: they cannot be read alone. */
  divisionResults?(leagueTeamRef: string): JobSpec;
  /**
   * The divisions whose players say most about `division`, nearest first, in the source's own order of preference. Pure, no
   * fetch; the engine keeps those the season has and walks them a few at a time while a division is thin. Absent: none is borrowed.
   */
  divisionNeighbours?(division: string): string[];
  /**
   * How strong a division is as a whole number: lower is stronger, and one step is one division apart (adjacent letters of one tier
   * differ by 1). Pure, no fetch. Absent, or undefined for a division it does not know: a player's record does not carry across.
   */
  divisionRank?(division: string): number | undefined;
  /** The class of a penalty from what the source prints, for a source that publishes penalties; without it a row reads as unknown. */
  penaltyClass?(row: {
    infraction: string;
    seconds: number | null;
    player: boolean;
  }): PenaltyClass;
}

/** A job's id: `name:key[:when][:part]`. Only the engine builds ids. */
export const jobId = (
  name: string,
  key: string,
  when?: string,
  part?: string,
) => [name, key, ...(when ? [when] : []), ...(part ? [part] : [])].join(":");

/** The runtime of the source with that stored id; undefined for anything else (`upload`, an unknown value). */
export const leagueSource = (id: string): LeagueSource | undefined =>
  Object.hasOwn(SOURCE_RUNTIMES, id)
    ? SOURCE_RUNTIMES[id as keyof typeof SOURCE_RUNTIMES]
    : undefined;

/** Every source's runtime. */
export const leagueSources = (): LeagueSource[] =>
  Object.values(SOURCE_RUNTIMES);

/** The KV key of one game's staged pages under its source's prefix; null when the source stages nothing. */
export function stageKey(
  provider: string,
  leagueRef: string,
  gameRef: string,
): string | null {
  const prefix = leagueSource(provider)?.sheet?.prefix;
  return prefix ? `${prefix}${provider}:${leagueRef}:${gameRef}` : null;
}

/** A stored sheet in today's shape: one held for review before sections existed is revived by its source, or has no sections when its source has no sheet. */
export function reviveSheet(
  provider: string,
  stored: LeagueSheetRecord,
): LeagueSheetRecord {
  if (stored.sections) return stored;
  const revive = leagueSource(provider)?.sheet?.revive;
  if (revive) return revive(stored);
  return {
    ...stored,
    sections: { goals: false, dressed: false, stats: false, penalties: false },
    complete: true,
  };
}
