import { useContext } from "react";
import { gameMatchup, gameStage } from "../../../brand";
import { useSessionClock } from "../../../session-clock";
import type { Hero, PlayerGameRow } from "../api";
import { GameClock, opponentTeam, ownTeam } from "../shared";

/** Home receives the combined place, detail receives the rink separately. */
export function rinkOf(row: PlayerGameRow, room?: string | null) {
  const place = row.place.trim();
  if (!room) return place;
  if (place === room) return "";
  const suffix = ` · ${room}`;
  return place.endsWith(suffix) ? place.slice(0, -suffix.length) : place;
}

/** A game may still read "started" while waiting for a result. Wake at
 * the scheduled end, even if the next read is still in flight. */
export function useMatchup(
  row: PlayerGameRow,
  stage?: Hero["stage"],
  { tick = 30, expiresAt }: { tick?: number; expiresAt?: number } = {},
) {
  const deadlines = expiresAt ? [row, { startsAt: expiresAt }] : [row];
  const now = Math.floor(
    useSessionClock(deadlines, row.timeZone, useContext(GameClock), tick),
  );
  const practice = row.kind === "practice";
  const game = {
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    timeZone: row.timeZone,
    now,
    ...gameMatchup({
      team: ownTeam(row),
      opponent: practice ? null : opponentTeam(row),
      status:
        row.state === "scheduled" && stage === "started"
          ? "started"
          : row.state,
      result: row.result,
      home: row.home,
    }),
  };
  return { ...game, state: gameStage({ ...game, practice }) };
}
