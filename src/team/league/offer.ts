import { OPEN_LEAGUE, OPEN_TEAM, OPEN_TEAMS } from "../../copy";
import { webUrl } from "../../discord-layout";
import { sourceWhere } from "./active";
import type { Capability } from "./provider";
import { sourceOf } from "./sources";

/**
 * What a team's league source offers, and so which league features appear (design 3.2, L08). The dashboard's menu and
 * pages, Game Day, and the Discord controls and links all ask here; none of them names a source or decides alone.
 * A team with no source (or one that is off or unregistered) is offered nothing.
 */

type Off = { LEAGUE_SOURCES_OFF?: string };
type Reader = { storage: { sql: Pick<SqlStorage, "exec"> }; env?: Off };

export type TeamOffer = {
  source: string;
  name: string;
  /** Everything the source reads at any scope. */
  capabilities: readonly Capability[];
  /** The team has an active link, so there is a league team to read. */
  linked: boolean;
};

/** What shows, derived from the offers in view: one team, or every team of the server. */
export type LeagueFeatures = {
  /** The League page, its menu item, and the links to it. */
  page: boolean;
  /** Sync now: a source that reads a schedule and a team linked to it. */
  sync: boolean;
  /** League player statuses and the links between people and league players. */
  roster: boolean;
  /** The League choice for a team's logo. */
  logos: boolean;
  /** The sources in use, for a line that names where the data comes from. */
  sources: { id: string; name: string }[];
};

export const sourceCapabilities = (id: string): Capability[] => {
  const scopes = sourceOf(id)?.scopes ?? {};
  return [...new Set([...(scopes.schedule ?? []), ...(scopes.full ?? [])])];
};

/** The offer of each team that has a registered source that is on, by team id. */
export function teamOffers(
  core: Reader,
  teamId?: string,
): Map<string, TeamOffer> {
  const rows = core.storage.sql
    .exec<{ team_id: string; source: string; linked: number }>(
      `SELECT s.team_id, s.source,
         EXISTS (SELECT 1 FROM available_league_links l WHERE l.team_id = s.team_id AND l.provider = s.source AND l.conflict IS NULL) AS linked
       FROM team_league_sources s JOIN teams t ON t.id = s.team_id
       WHERE t.archived_at IS NULL AND ${sourceWhere(core.env)}${teamId ? " AND s.team_id = ?" : ""}`,
      ...(teamId ? [teamId] : []),
    )
    .toArray();
  return new Map(
    rows.map((row) => [
      row.team_id,
      {
        source: row.source,
        name: sourceOf(row.source)?.name ?? row.source,
        capabilities: sourceCapabilities(row.source),
        linked: Boolean(row.linked),
      },
    ]),
  );
}

export const offers = (offer: TeamOffer | undefined, capability: Capability) =>
  Boolean(offer?.capabilities.includes(capability));

/** The source can be read in two scopes (the Fetch choice means something). */
export const readsTwoScopes = (offer: TeamOffer) => {
  const scopes = sourceOf(offer.source)?.scopes;
  return !!scopes?.schedule && !!scopes?.full;
};

/** The features of a set of offers. */
export function featuresOf(offered: Iterable<TeamOffer>): LeagueFeatures {
  const list = [...offered];
  const any = (capability: Capability) =>
    list.some((offer) => offers(offer, capability));
  const sources = new Map(list.map((offer) => [offer.source, offer.name]));
  return {
    page: any("schedule"),
    sync: list.some((offer) => offer.linked && offers(offer, "schedule")),
    roster: any("roster"),
    logos: any("logos"),
    sources: [...sources].map(([id, name]) => ({ id, name })),
  };
}

/** The features for one team, or for the whole server when no team is named. */
export const leagueFeatures = (core: Reader, teamId?: string) =>
  featuresOf(teamOffers(core, teamId).values());

/** The dashboard page a Discord message leads a manager to: League where the team's source offers it, the team's page otherwise. */
export function dashboardLink(core: Reader, teamId?: string | null) {
  if (leagueFeatures(core, teamId ?? undefined).page)
    return { label: OPEN_LEAGUE, url: webUrl("/league") };
  return teamId
    ? { label: OPEN_TEAM, url: webUrl(`/teams/${teamId}`) }
    : { label: OPEN_TEAMS, url: webUrl("/teams") };
}
