import type { Core } from "../../core/module";
import { PACKS } from "../../stick-puck/packs";
import { zonedEpoch } from "../../stick-puck/time";
import { directoryData } from "../league/directory";
import type { LeagueGameRecord } from "../league/provider";
import { leagueId, type ScoutLink } from "./scout-teams";

export type ScoutGame = {
  key: string;
  home: string;
  away: string;
  homeName: string;
  awayName: string;
  startsAt: number;
  /** The configured game window, not measured recording coverage. */
  minutes: number;
  rink: string;
  venue?: string;
  surface?: string;
};

const label = (value: string) =>
  value.trim().toLowerCase().replace(/\s+/g, " ");
const known = (value: string) =>
  value.trim() && !/^(?:tbd|tba|unknown|n\/a|-+)$/i.test(value.trim());

// Map exact rink directory labels only. A short label such as "Rink 1"
// alone is not a venue. The recording provider confirms its own catalog.
type Place = { venue: string; surface: string };
function rinkLabels() {
  const labels = new Map<string, Place | null>();
  function include(text: string, place: Place) {
    const key = label(text);
    const old = labels.get(key);
    labels.set(
      key,
      old === undefined ||
        (old?.venue === place.venue && old.surface === place.surface)
        ? place
        : null,
    );
  }
  for (const pack of Object.values(PACKS)) {
    for (const { name: venue, surfaces } of pack.rinks) {
      for (const [raw, surface] of Object.entries(surfaces ?? {})) {
        if (!surface) continue;
        const place = { venue, surface };
        if (raw !== surface) include(raw, place);
        for (const sheet of [raw, surface])
          for (const sep of [" ", ", ", " · ", " - "])
            include(venue + sep + sheet, place);
      }
    }
  }
  return labels;
}
let locations: ReturnType<typeof rinkLabels> | undefined;

export type Final = Pick<
  LeagueGameRecord,
  "gameRef" | "home" | "away" | "rink"
> & { startsAt: number };

type Sides = { home: string; away: string };

// Some schedule exports provide names with no IDs. A final in this exact
// competition identifies both sides. Otherwise require a unique season name.
function identities(core: Core, link: ScoutLink, name: string, refs: string[]) {
  const { provider, leagueRef, seasonRef, teamId, leagueTeamRef } = link;
  const season = [provider, leagueRef, seasonRef];
  const sql = core.storage.sql;
  const names = new Map<string, string | null>();
  function add(name: string, ref: string) {
    if (!ref.trim() || !name.trim()) return;
    const key = label(name);
    names.set(key, !names.has(key) || names.get(key) === ref ? ref : null);
  }
  add(name, leagueTeamRef);
  for (const row of sql.exec<{ name: string; ref: string }>(
    "SELECT name,league_team_ref ref FROM league_teams WHERE provider=? AND league_ref=? AND season_ref=?",
    ...season,
  ))
    add(row.name, row.ref);
  for (const row of directoryData(core, provider).teams ?? [])
    if (row.seasonRef === seasonRef) add(row.name, row.leagueTeamRef);
  const own = new Set<string>();
  for (const row of sql.exec<{
    game_ref: string | null;
    opponent_ref: string | null;
    opponent: string;
  }>(
    "SELECT game_ref,opponent_ref,opponent FROM games WHERE provider=? AND league_ref=? AND season_ref=? AND team_id=?",
    ...season,
    teamId,
  )) {
    if (row.game_ref) own.add(row.game_ref);
    if (row.opponent_ref) add(row.opponent, row.opponent_ref);
  }
  const results = new Map<string, Sides | null>();
  for (const { game_ref, home, away } of sql.exec<Sides & { game_ref: string }>(
    `SELECT DISTINCT game_ref,home_ref home,away_ref away FROM division_results
      WHERE provider=?1 AND league_ref=?2 AND season_ref=?3 AND game_ref IN (SELECT value FROM json_each(?4))`,
    ...season,
    JSON.stringify(refs),
  ))
    results.set(game_ref, results.has(game_ref) ? null : { home, away });
  return (g: Final) => {
    const result = results.get(g.gameRef);
    if (own.has(g.gameRef) || result === null) return;
    const side = (key: keyof Sides) => {
      const team = g[key];
      const named = names.get(label(team.name));
      const ref = result?.[key] ?? team.ref ?? named;
      if (
        !ref?.trim() ||
        (team.ref && ref !== team.ref) ||
        (named && named !== ref) ||
        (named === null && !result) ||
        (ref === leagueTeamRef && label(team.name) !== label(name))
      )
        return;
      return ref;
    };
    const home = side("home"),
      away = side("away");
    if (
      !home ||
      !away ||
      home === away ||
      home === link.ownRef ||
      away === link.ownRef ||
      (home !== leagueTeamRef && away !== leagueTeamRef)
    )
      return;
    return { home: leagueId(link, home), away: leagueId(link, away) };
  };
}

// Retain only public final fixture fields during the feed TTL. Resolve local
// evidence on each read so a corrected result or a newly linked own game
// takes effect immediately, including when it changes the last N.
export function finalRows(
  link: ScoutLink,
  records: LeagueGameRecord[],
): Final[] {
  const games = new Map<string, Final | null>();
  for (const g of records) {
    if (g.seasonRef !== link.seasonRef || !g.gameRef.trim()) continue;
    if (games.has(g.gameRef)) {
      games.set(g.gameRef, null);
      continue;
    }
    games.set(g.gameRef, null);
    if (
      g.status !== "final" ||
      g.practice ||
      g.homeKnown === false ||
      !known(g.rink) ||
      !known(g.home.name) ||
      !known(g.away.name)
    )
      continue;
    let startsAt: number | null;
    try {
      startsAt = zonedEpoch(g.localDate, g.localTime, link.zone);
    } catch {
      continue;
    }
    if (startsAt === null) continue;
    games.set(g.gameRef, {
      gameRef: g.gameRef,
      home: g.home,
      away: g.away,
      startsAt,
      rink: g.rink.trim(),
    });
  }
  return [...games.values()]
    .filter((g) => g !== null)
    .sort(
      (a, b) => b.startsAt - a.startsAt || a.gameRef.localeCompare(b.gameRef),
    );
}

export function scoutGames(
  core: Core,
  selected: { link: ScoutLink; name: string; minutes: number },
  rows: Final[],
  now: number,
  count: number,
): ScoutGame[] {
  const { link, name, minutes } = selected;
  const sides = identities(
    core,
    link,
    name,
    rows.map((g) => g.gameRef),
  );
  const games: ScoutGame[] = [];
  for (const g of rows) {
    if (g.startsAt + minutes * 60 > now) continue;
    const refs = sides(g);
    if (!refs) continue;
    locations ??= rinkLabels();
    games.push({
      key: leagueId(link, g.gameRef),
      ...refs,
      homeName: g.home.name.trim(),
      awayName: g.away.name.trim(),
      startsAt: g.startsAt,
      minutes,
      rink: g.rink,
      ...locations.get(label(g.rink)),
    });
    if (games.length === count) break;
  }
  return games;
}
