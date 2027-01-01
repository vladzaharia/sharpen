import { gameDateTime } from "../../core/game-clock";
import { scrimmageKey } from "./scrimmage-types";
import type { HoneData } from "./view";

/** One scrimmage can be known twice: as an evening of the archive and as a game
 * of our own list that was reviewed. They are a pair when exactly one such game
 * has that day in the club's zone. */
export function evenings(
  data: Pick<HoneData, "evidence" | "replays" | "scrimmages">,
  zone?: string,
) {
  const { evidence } = data;
  const games = new Map<string, Set<string>>();
  const found = (id: string, at: number) => {
    // The archive's own address is no game of our list.
    if (id.startsWith(scrimmageKey(""))) return;
    const day = gameDateTime(at, zone).toPlainDate().toString();
    games.set(day, (games.get(day) ?? new Set()).add(id));
  };
  for (const { games: dates } of [
    ...(evidence?.team ?? []),
    ...(evidence?.personal ?? []),
    ...(evidence?.group ?? []),
    ...(evidence?.players ?? []).flatMap((p) => p.findings),
  ])
    for (const { id, at, session } of dates)
      if (session === "scrimmage") found(id, at);
  for (const { game, kind, startsAt, sessionId } of data.replays ?? [])
    if (kind === "scrimmage" && !sessionId) found(game, startsAt);

  const sessions = data.scrimmages?.sessions ?? [];
  const paired = new Map<string, string>();
  for (const { date } of sessions) {
    const [one, another] = games.get(date) ?? [];
    if (one && !another) paired.set(scrimmageKey(date), one);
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
