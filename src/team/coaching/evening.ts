import { gameDateTime } from "../../core/game-clock";
import { scrimmageKey } from "./scrimmage-types";
import type { HoneData } from "./view";

type Known = Pick<HoneData, "evidence" | "replays" | "scrimmages">;

const built = new WeakMap<Known, Map<string, ReturnType<typeof pair>>>();

/** One scrimmage can be known twice: as an evening of the archive and as a game
 * of our own list that was reviewed. They are a pair when exactly one such game
 * has that day in the club's zone and was played while the archive's ran. */
export function evenings(data: Known, zone?: string) {
  const zones = built.get(data) ?? new Map();
  built.set(data, zones);
  const known = zones.get(zone ?? "") ?? pair(data, zone);
  zones.set(zone ?? "", known);
  return known;
}

/** The half of a date a jersey is reported on: the game's own where its plays
 * were graded by that jersey, else the archive's. */
export const reportHalf = (
  game: string,
  session: { date: string } | undefined,
  graded: boolean,
) => (session && !graded ? scrimmageKey(session.date) : game);

function pair(data: Known, zone?: string) {
  const { evidence } = data;
  const games = new Map<string, { day: string; times: [number, number][] }>();
  const found = (id: string, from: number, to = from) => {
    // Neither the archive's own address nor a booked ice time, a drop-in
    // among them, is a game of our list.
    if (id.startsWith(scrimmageKey("")) || id.startsWith("ice-")) return;
    const game = games.get(id) ?? {
      day: gameDateTime(from, zone).toPlainDate().toString(),
      times: [],
    };
    game.times.push([from, to]);
    games.set(id, game);
  };
  for (const { games: dates } of [
    ...(evidence?.team ?? []),
    ...(evidence?.personal ?? []),
    ...(evidence?.group ?? []),
    ...(evidence?.players ?? []).flatMap((p) => p.findings),
  ])
    for (const { id, at, session } of dates)
      if (session === "scrimmage") found(id, at);
  for (const { game, kind, startsAt, seconds, sessionId } of data.replays ?? [])
    if (kind === "scrimmage" && !sessionId)
      found(game, startsAt, startsAt + seconds);

  const sessions = data.scrimmages?.sessions ?? [];
  const paired = new Map<string, string>();
  for (const { date, startsAt, endsAt } of sessions) {
    // The server's rule for the same session: the two overlap. A finding knows
    // only its start, which then lies within.
    const [one, another] = [...games].filter(
      ([, g]) =>
        g.day === date &&
        g.times.some(
          ([from, to]) => from < endsAt && (from >= startsAt || to > startsAt),
        ),
    );
    if (one && !another) paired.set(scrimmageKey(date), one[0]);
  }
  /** The one id a date goes by: the game's own for a pair. */
  const id = (game: string) => paired.get(game) ?? game;
  return {
    id,
    /** The evening of the archive behind either address. */
    session: (game: string) =>
      sessions.find((s) => id(scrimmageKey(s.date)) === id(game)),
  };
}
