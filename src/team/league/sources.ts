import { LEAGUE_SOURCE_NAMES } from "../../copy";
import { DEFAULT_TIMEZONE } from "../../zones";
import type { Capability } from "./provider";
import { KHL_LEAGUE_REF, KHL_LEGACY_LEAGUE_REF } from "./sources/khl/refs";

/** The zone league times are read in when a link or source names none. */
export const DEFAULT_ZONE = DEFAULT_TIMEZONE;

/** The league sources, one registry. Pure data; look a source up with `sourceOf`, never by a literal id. */
export type SourceId = keyof typeof LEAGUE_SOURCE_NAMES;
export type SourceDescriptor = {
  id: SourceId;
  name: (typeof LEAGUE_SOURCE_NAMES)[SourceId];
  link: "team-url" | "calendar-url";
  hosts: { fixed: readonly string[]; origin: string } | { perLink: true };
  zone: string;
  scopes: Partial<Record<"schedule" | "full", readonly Capability[]>>;
  politeness: {
    minGapMs: number;
    perServerDay: number;
    sourceDay: number;
    perHostDay?: number;
    minIntervalMs?: number;
  };
  auth: { kind: "none" };
  parserVersion: number;
  botLine: string;
  terms: { basis: "public-pages" | "user-supplied"; note: string };
  /** The readable page of a league player, or null when the league has none. */
  playerPage?(
    playerRef: string,
    leagueTeamRef: string,
    seasonRef: string,
  ): string | null;
};

/**
 * What a per-link source gets when its descriptor leaves a limit out: one host is asked for at most 48 times a
 * day and a link at most once in 6 hours. These are the calendar source's own numbers, the loosest a per-link
 * source may have; a missing limit is never unlimited.
 */
export const DEFAULT_PER_HOST_DAY = 48;
export const DEFAULT_MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

const isLimit = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

/** A limit that is set must be a positive finite number; the optional ones may be left out. */
export function assertPoliteness(
  id: string,
  politeness: SourceDescriptor["politeness"],
): void {
  for (const [name, value] of Object.entries(politeness))
    if (!isLimit(value))
      throw new Error(
        `League source ${id}: ${name} must be a positive number.`,
      );
  for (const name of ["minGapMs", "perServerDay", "sourceDay"] as const)
    if (!isLimit(politeness[name]))
      throw new Error(
        `League source ${id}: ${name} must be a positive number.`,
      );
}

const KHL_SCHEDULE = [
  "schedule",
  "results",
  "teamIds",
  "logos",
  "rulesFile",
] as const;

export const LEAGUE_SOURCES: Readonly<Record<SourceId, SourceDescriptor>> = {
  khl: {
    id: "khl",
    name: LEAGUE_SOURCE_NAMES.khl,
    link: "team-url",
    hosts: {
      fixed: ["krakenhockeyleague.com", "www.krakenhockeyleague.com"],
      origin: "https://krakenhockeyleague.com",
    },
    zone: DEFAULT_ZONE,
    scopes: {
      schedule: KHL_SCHEDULE,
      full: [
        ...KHL_SCHEDULE,
        "roster",
        "playerIds",
        "sheet",
        "suspensions",
        "playerHome",
        "restricted",
      ],
    },
    politeness: {
      minGapMs: 10_000,
      perServerDay: 150,
      sourceDay: 2000,
    },
    auth: { kind: "none" },
    parserVersion: 1,
    botLine:
      "SharpenBot reads public schedule and game pages of the Kraken Hockey League website for the teams that use Sharpen.",
    terms: {
      basis: "public-pages",
      note: "Public schedule and game pages, robots.txt obeyed.",
    },
    playerPage: (playerRef, leagueTeamRef, seasonRef) =>
      `https://krakenhockeyleague.com/player/${encodeURIComponent(playerRef)}/home/?team=${encodeURIComponent(leagueTeamRef)}&season=${encodeURIComponent(seasonRef)}`,
  },
};

/** The registered source with that stored id; undefined for anything else (`upload`, an unknown value). */
export const sourceOf = (id: string): SourceDescriptor | undefined =>
  Object.hasOwn(LEAGUE_SOURCES, id)
    ? LEAGUE_SOURCES[id as SourceId]
    : undefined;

for (const source of Object.values(LEAGUE_SOURCES))
  assertPoliteness(source.id, source.politeness);

export const budgetValue = (value: unknown, fallback: number) => {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : fallback;
};

/** What the /bot page states: the Kraken Hockey League's limits as the feed enforces them (the environment can only lower them). */
export const botLimits = (env: {
  LEAGUE_DAILY_BUDGET?: unknown;
  LEAGUE_GLOBAL_BUDGET?: unknown;
}) => {
  const { minGapMs, perServerDay, sourceDay } = LEAGUE_SOURCES.khl.politeness;
  return {
    gap: minGapMs / 1000,
    daily: Math.min(
      perServerDay,
      budgetValue(env.LEAGUE_DAILY_BUDGET, perServerDay),
    ),
    global: Math.min(
      sourceDay,
      budgetValue(env.LEAGUE_GLOBAL_BUDGET, sourceDay),
    ),
  };
};

export const LEAGUE_SOURCE_IDS = Object.keys(LEAGUE_SOURCES) as SourceId[];

/** The ids in `LEAGUE_SOURCES_OFF`: trimmed, lower case, empty parts dropped. */
const offIds = (env: { LEAGUE_SOURCES_OFF?: string }) =>
  String(env.LEAGUE_SOURCES_OFF ?? "")
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);

/** The per-source kill switch: `LEAGUE_SOURCES_OFF` is a comma list of source ids, matched without case. */
export const sourceOff = (
  env: { LEAGUE_SOURCES_OFF?: string },
  id: string,
): boolean => offIds(env).includes(id);

/** Entries of `LEAGUE_SOURCES_OFF` that name no registered source: a switch that does nothing. */
export const unknownSourcesOff = (env: { LEAGUE_SOURCES_OFF?: string }) =>
  offIds(env).filter((id) => !sourceOf(id));

/** The references links of that league were stored under before today's one: what a record keyed by an old one still means. */
export const legacyLeagueRefs = (
  provider: string,
  leagueRef: string,
): string[] =>
  provider === "khl" && leagueRef === KHL_LEAGUE_REF
    ? [KHL_LEGACY_LEAGUE_REF]
    : [];
