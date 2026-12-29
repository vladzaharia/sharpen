/** Chooses which game of a team's next opponent is read, within the month's limit.
 * This only decides: it reads the schedule and writes nothing. */
import { Temporal } from "@js-temporal/polyfill";
import type { GameRow } from "../games";
import { resolvedDivision } from "../opponent-division";
import { chance, MIN_GAMES } from "../strength/model";
import { teamStrength } from "../strength/read";
import { iceRink } from "./ice-rinks";
import { resolvedOpponent } from "./identity";
import type { ScoutGame } from "./scout-games";

const day = 86400;
const half = 1800;
/** How far ahead the next opponent is looked for. */
export const scoutAhead = 14 * day;
/** LiveBarn keeps film 30 days. After this it is too late to begin. */
const lastDay = 28 * day;
/** LiveBarn has a game whole two hours after its end. */
const ready = 2 * 3600;
/** A team's month of scouting. */
export const scoutLimit = { micros: 10_000_000, minutes: 600 };
/** Every team's month together. */
export const scoutLimitAll = { micros: 50_000_000, minutes: 2400 };
/** Fetching and power for one reading, estimated. It asks OpenAI for nothing. */
export const scoutReadingMicros = 200_000;

export type ScoutSource = "own" | "read" | "store" | "livebarn";
const order: ScoutSource[] = ["own", "read", "store", "livebarn"];

const dayOf = ({ starts_at, time_zone }: GameRow) =>
  Temporal.Instant.fromEpochMilliseconds(starts_at * 1000)
    .toZonedDateTimeISO(time_zone)
    .toPlainDate()
    .toString();

/** How far from even a game looks by strength; undefined while it is silent. */
function uneven(
  sql: SqlStorage,
  game: Pick<GameRow, "team_id" | "home">,
  opponent: string,
) {
  const found = resolvedDivision(sql, opponent);
  if (!found) return;
  const { season, division, opponentRef } = found;
  const { speaking, teams } = teamStrength(sql, season, division);
  if (!speaking) return;
  const [link] = sql
    .exec<{ ref: string }>(
      `SELECT league_team_ref AS ref FROM team_league_links
       WHERE team_id=? AND provider=? AND league_ref=? AND season_ref=? AND conflict IS NULL`,
      game.team_id,
      season.provider,
      season.leagueRef,
      season.seasonRef,
    )
    .toArray();
  // A team of another division is not in these ratings.
  const ours = link && teams.get(link.ref);
  const theirs = teams.get(opponentRef);
  if (!ours || !theirs || Math.min(ours.games, theirs.games) < MIN_GAMES)
    return;
  const [home, away] = game.home === 0 ? [theirs, ours] : [ours, theirs];
  return Math.abs(chance(home, away) - 0.5);
}

/** The opponents of the next day with a league game or playoff, the nearer to
 * even first where strength can say so of all, else in the order played. A
 * practice or a scrimmage in between does not hide them, and a cancelled or
 * postponed game is passed over. */
export function nextOpponents(sql: SqlStorage, teamId: string, now: number) {
  const games = sql
    .exec<GameRow>(
      `SELECT * FROM games WHERE team_id=? AND archived_at IS NULL AND status='scheduled'
       AND kind IN ('game','playoff') AND starts_at>? AND starts_at<=? ORDER BY starts_at,id`,
      teamId,
      now,
      now + scoutAhead,
    )
    .toArray();
  const [first] = games;
  const next = games
    .filter((game) => first && dayOf(game) === dayOf(first))
    .flatMap((game) => {
      const opponent = resolvedOpponent(sql, game);
      return opponent
        ? [{ game, opponent, gameId: game.id, startsAt: game.starts_at }]
        : [];
    });
  const scored =
    next.length > 1
      ? next.map((n) => ({ n, off: uneven(sql, n.game, n.opponent) }))
      : [];
  const ordered =
    scored.length && scored.every((s) => s.off !== undefined)
      ? scored.sort((a, b) => (a.off ?? 0) - (b.off ?? 0)).map((s) => s.n)
      : next;
  return ordered.map(({ game: _, ...n }) => n);
}

export const nextOpponent = (sql: SqlStorage, teamId: string, now: number) =>
  nextOpponents(sql, teamId, now)[0];

/** A reading that came to nothing: one more game of that opponent may be read. */
const lost = new Set(["failed", "cancelled", "record"]);
export const bought = (readings: { reason?: string | null }[]) =>
  readings.length > 1 || readings.some((r) => !lost.has(r.reason ?? ""));

/** The month a purchase counts in. */
export const scoutMonth = (at: number) =>
  Temporal.Instant.fromEpochMilliseconds(at * 1000)
    .toZonedDateTimeISO("America/Los_Angeles")
    .toPlainDate()
    .toString()
    .slice(0, 7);

/** LiveBarn counts every half hour a game touches. */
export const scoutMinutes = ({
  startsAt,
  minutes,
}: Pick<ScoutGame, "startsAt" | "minutes">) =>
  (Math.ceil((startsAt + minutes * 60) / half) - Math.floor(startsAt / half)) *
  30;

/** One reading a team was given, as its ledger keeps it. */
export type ScoutSpent = {
  opponent: string;
  month: string;
  micros: number;
  minutes: number;
  /** Why it gave nothing, and what was read. */
  reason?: string | null;
  key?: string | null;
  venue?: string | null;
  surface?: string | null;
  at?: number;
};
export type ScoutFilm = {
  game: ScoutGame;
  /** Where its film can be had, if anywhere. `own` and `read` need no order. */
  sources: ScoutSource[];
};
export type ScoutSkip =
  /** Own film waits: it goes first. */
  "own_first" | "no_film" | "no_rink" | "bought" | "dollars" | "minutes";
export type ScoutChoice =
  | { read: ScoutFilm["game"]; source: "store" | "livebarn"; minutes: number }
  /** The film is read already: there is nothing to order. */
  | { have: ScoutFilm["game"]; source: "own" | "read" }
  | { skip: ScoutSkip };

/** One game of one opponent: our own film of them, one already read, then the
 * latest that can be had from the store, then from LiveBarn. */
export function chooseScout({
  opponent,
  films,
  spent,
  ownWaiting,
  now,
}: {
  opponent: string;
  films: ScoutFilm[];
  spent: ScoutSpent[];
  ownWaiting: boolean;
  now: number;
}): ScoutChoice {
  const latest = [...films]
    .filter(
      ({ game }) =>
        (game.home === opponent || game.away === opponent) &&
        game.startsAt + game.minutes * 60 + ready <= now,
    )
    .sort(
      (a, b) =>
        b.game.startsAt - a.game.startsAt ||
        a.game.key.localeCompare(b.game.key),
    );
  for (const source of ["own", "read"] as const) {
    const film = latest.find(({ sources }) => sources.includes(source));
    if (film) return { have: film.game, source };
  }
  const mine = spent.filter((s) => s.opponent === opponent);
  if (bought(mine)) return { skip: "bought" };
  // A rink whose film gave nothing lately comes after another, where there is one.
  const failed = spent.filter(
    (s) =>
      (s.reason === "failed" || s.reason === "record") &&
      (s.at ?? 0) >= now - lastDay,
  );
  const doubted = ({ venue, surface }: ScoutGame) =>
    Number(failed.some((s) => s.venue === venue && s.surface === surface));
  const untried = latest
    .filter(({ game }) => !spent.some((s) => s.key === game.key))
    .sort((a, b) => doubted(a.game) - doubted(b.game));
  if (ownWaiting) return { skip: "own_first" };
  const month = spent.filter((s) => s.month === scoutMonth(now));
  const sum = (key: "micros" | "minutes") =>
    month.reduce((total, s) => total + s[key], 0);
  if (sum("micros") + scoutReadingMicros > scoutLimit.micros)
    return { skip: "dollars" };
  // A game bought for another opponent of ours is film, and not to be had twice.
  let skip: ScoutSkip = untried.length < latest.length ? "bought" : "no_film";
  for (const source of order.slice(2) as ("store" | "livebarn")[])
    for (const { game, sources } of untried) {
      if (!sources.includes(source)) continue;
      // The store keeps what LiveBarn has dropped.
      if (source === "livebarn" && game.startsAt < now - lastDay) continue;
      const { venue, surface } = game;
      if (!venue || !surface || !iceRink({ venue, surface })) {
        skip = "no_rink";
        continue;
      }
      const minutes = source === "store" ? 0 : scoutMinutes(game);
      if (sum("minutes") + minutes > scoutLimit.minutes) {
        skip = "minutes";
        continue;
      }
      return { read: game, source, minutes };
    }
  return { skip };
}
