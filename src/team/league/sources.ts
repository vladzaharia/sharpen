import { LEAGUE_SOURCE_NAMES } from "../../copy";
import type { Capability } from "./provider";
import { ROBOTS_AGENT } from "./robots";

/** The league sources, one registry. Pure data; look a source up with `sourceOf`, never by a literal id. */
export type SourceId = keyof typeof LEAGUE_SOURCE_NAMES;
export type RobotsPolicy = { agent: string; unavailable: "allow" };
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
    reserve: number;
    minIntervalMs?: number;
    robots: RobotsPolicy;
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
    zone: "America/Los_Angeles",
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
      reserve: 0,
      robots: { agent: ROBOTS_AGENT, unavailable: "allow" },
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

export const LEAGUE_SOURCE_IDS = Object.keys(LEAGUE_SOURCES) as SourceId[];

/** The per-source kill switch: `LEAGUE_SOURCES_OFF` is a comma list of source ids. */
export const sourceOff = (
  env: { LEAGUE_SOURCES_OFF?: string },
  id: string,
): boolean =>
  String(env.LEAGUE_SOURCES_OFF ?? "")
    .split(",")
    .some((part) => part.trim() === id);
