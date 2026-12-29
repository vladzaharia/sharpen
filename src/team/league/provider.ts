import type { SourceId } from "./sources";

export type Scope = "off" | "schedule" | "full";
export type Capability =
  | "schedule"
  | "results"
  | "roster"
  | "playerIds"
  | "teamIds"
  | "logos"
  | "rulesFile"
  | "sheet"
  | "suspensions"
  | "playerHome"
  | "restricted"
  | "divisionStats";
/** One unit of league work (5.5). The refs are the provider's own ids as strings. */
export type SyncJob = {
  kind: string;
  seasonRef?: string;
  leagueTeamRef?: string;
  gameRef?: string;
  playerRef?: string;
  /** logo: the filename on the league site. */
  file?: string;
  /** rules-file: the link found on the site. */
  url?: string;
  /** suspensions: which page of the list, from 1. */
  pageNumber?: number;
  conditional?: { etag?: string; lastModified?: string };
};
export type PlanContext = { scope: Scope };
export type ParseContext = {
  seasonRef?: string;
  leagueTeamRef?: string;
  /** upload: the server team's name, and which side its rows are for. */
  teamName?: string;
  side?: Side;
  gameRef?: string;
};

export interface LeagueProvider {
  id: SourceId | "upload";
  /** schedule: schedule, results, teamIds, logos, rulesFile; full: all. */
  capabilities(scope: Scope): Set<Capability>;
  /** [] when the scope excludes the job. */
  plan(job: SyncJob, ctx: PlanContext): FeedRequest[];
  parse(job: SyncJob, inputs: FeedResponse[], ctx: ParseContext): SyncBatch;
  /** No fetch. */
  parseUrl(
    url: string,
  ): { leagueTeamRef?: string; seasonRef?: string; gameRef?: string } | null;
}

export type FeedRequest = {
  key: string;
  url: string;
  page: string;
  accept: "csv" | "json" | "html" | "text" | "image" | "pdf";
  ttlMs: number;
  maxBytes: number;
  conditional?: { etag?: string; lastModified?: string };
  /** Budget class, shed lowest first (5.1 rule 8); `LeagueFeed.request` requires it. */
  cls?: 0 | 1 | 2 | 3 | 4 | 5;
  /** Sync Now: skip the TTL, still conditional; a copy under 10 minutes old serves it. */
  bypassTtl?: boolean;
  /** A copy read before this time (ms) does not serve. */
  notBefore?: number;
};
/** An image body is a binary string: one character per byte. */
/** Why the last read of a calendar link failed: a small closed set, kept with the link and shown to its administrator. */
export const LINK_FAILURES = [
  "robots",
  "large",
  "type",
  "unreachable",
  "redirect",
] as const;
export type LinkFailure = (typeof LINK_FAILURES)[number];
/** The failures a new read cannot cure: the link has to change. The rest may pass on their own. */
export const LINK_FAILURE_FINAL: readonly LinkFailure[] = [
  "robots",
  "large",
  "type",
  "redirect",
];

export type FeedResponse = {
  key: string;
  status: number;
  body: string;
  etag?: string;
  lastModified?: string;
  fetchedAt: number;
  fromCache: boolean;
  /** Status 0, nothing sent. */
  refused?: "disallowed" | "scope" | "budget";
  /** Status 0 from a link a person supplies: why it could not be read. */
  reason?: LinkFailure;
};

export type LeagueSeasonRecord = { seasonRef: string; name?: string };
export type LeagueTeamRecord = {
  leagueTeamRef: string;
  name: string;
  logoFile?: string;
  /** The league's label for the team's division, when the page names it. */
  division?: string;
};
export type LeagueRosterRecord = {
  leagueTeamRef: string;
  seasonRef: string;
  playerRef: string;
  name: string;
  number: string;
  position: "Goalie" | "Skater" | "";
};

/** The coverage season of a rolling window (the KHL ticker): never a full season. Stored as "". Must stay falsy: `coverage.season || job.seasonRef` reads it as "no season". Misses are counted only by a job that reads the whole schedule, never by a round after a game (sync.ts). */
export const ROLLING_WINDOW = "";

export type SyncBatch = {
  /** `complete` is false when a block or a row was missing or dropped; apply never counts a miss on an incomplete batch. A rolling window has season `ROLLING_WINDOW`. */
  coverage: { season: string; team?: string; complete: boolean };
  seasons?: LeagueSeasonRecord[];
  teams?: LeagueTeamRecord[];
  games?: LeagueGameRecord[];
  roster?: LeagueRosterRecord[];
  sheet?: LeagueSheetRecord;
  suspensions?: LeagueSuspensionRecord[];
  /** One page of a division's weekly read; stored by `league/division.ts` and never shown. */
  division?: LeagueDivisionRecord;
  logo?:
    | {
        leagueTeamRef: string;
        file: string;
        hash: string;
        mime: "image/png" | "image/jpeg" | "image/gif";
      }
    | { leagueTeamRef: string; unchanged: true }
    | { leagueTeamRef: string; unusable: string };
  warnings: string[];
};
export type LeagueGameRecord = {
  gameRef: string;
  seasonRef: string;
  localDate: string;
  localTime: string;
  rink: string;
  home: { ref?: string; name: string };
  away: { ref?: string; name: string };
  status: "scheduled" | "postponed" | "cancelled" | "final" | "forfeit";
  score?: { home: number; away: number };
  decidedIn?: "REG" | "OT" | "SO";
  practice?: boolean;
  /** False when the source does not say which side is home: the game is stored with no home or away. */
  homeKnown?: false;
};
export type Side = "home" | "away";
export type LeagueSheetRecord = {
  gameRef: string;
  seasonRef?: string;
  /** What the sheet holds, whatever its source calls its pages: a section that is false never clears what is stored. */
  sections: {
    /** `game_goals` are replaced only when true. */
    goals: boolean;
    /** `dressed` names who played; otherwise attendance reads the players and goalies. */
    dressed: boolean;
    /** `game_player_stats` (players and goalies) are replaced only when true. */
    stats: boolean;
    /** The game's penalties are replaced only when true. */
    penalties: boolean;
  };
  /** False while a section the source declares is still to arrive or did not parse whole: nothing is written until it is true. */
  complete: boolean;
  teams: {
    side: Side;
    leagueTeamRef?: string;
    name: string;
    logoFile?: string;
  }[];
  score?: { home: number; away: number };
  dressed: { side: Side; number: string; name: string; goalie: boolean }[];
  /** The source's list of who dressed leaves somebody's name or number out. */
  leftOut?: boolean;
  players: {
    side: Side;
    playerRef: string;
    name: string;
    number: string;
    goals: number;
    assists: number;
    pim: number;
  }[];
  goalies: {
    side: Side;
    playerRef: string;
    name: string;
    number: string;
    /** Null when the publisher only supplies a team total. */
    shotsAgainst: number | null;
    goalsAgainst: number | null;
    saves: number | null;
    minutes: string | null;
  }[];
  goals: {
    seq: number;
    side: Side;
    period: "1" | "2" | "3" | "OT" | "";
    clock: string;
    scorerRef?: string;
    assistRefs: string[];
    strength?: "EV" | "PP" | "SH" | "EN";
  }[];
  penalties: {
    seq: number;
    side: Side;
    playerRef: string | null;
    period: string;
    clock: string;
    infraction: string;
    seconds: number | null;
  }[];
};
/**
 * What one page of a division read holds. `teams` are the teams whose player rows this page lists whole: their stored
 * skaters and goalies are replaced by `skaters` and `goalies`. Results are final games only and are kept by game, never removed.
 * `divisionRef` is the league's own label for the division, as stored with its teams.
 */
export type LeagueDivisionRecord = {
  divisionRef: string;
  /** Every division of the season with the id of its standings page, when the page lists them; stored per season. */
  directory?: { divisionRef: string; standingsRef: string }[];
  teams?: string[];
  skaters?: {
    leagueTeamRef: string;
    playerRef: string;
    name: string;
    /** The sweater's, when the page gives one. */
    number?: number;
    games: number;
    goals: number;
    assists: number;
    pim: number;
  }[];
  goalies?: {
    leagueTeamRef: string;
    playerRef: string;
    name: string;
    number?: number;
    games: number;
    /** Saves over shots against, 0 to 1; null when the page lists none. */
    savePct: number | null;
    goalsAgainst: number;
  }[];
  /** Final games with identified home and away teams. A source can omit results when its page covers only players. */
  results?: {
    gameRef: string;
    homeRef: string;
    awayRef: string;
    homeScore: number;
    awayScore: number;
    /** The league's local time, to the minute: "2026-12-10T20:00". Left out when the page does not say it surely. */
    localStart?: string;
    /** Team names as the page writes them. A page of one team's results names only the other. */
    homeName?: string;
    awayName?: string;
  }[];
};
export type LeagueSuspensionRecord = {
  leagueKey: string;
  playerRef: string;
  leagueTeamRef: string;
  seasonRef: string;
  onDate: string;
  division: string;
  games: number;
};

export const emptyBatch = (
  season = "",
  team?: string,
  warning?: string,
): SyncBatch => ({
  coverage: { season, ...(team ? { team } : {}), complete: false },
  warnings: warning ? [warning] : [],
});
