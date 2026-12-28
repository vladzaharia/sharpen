// Who a Captain or Alternate can send one second of a game's film to: the
// teammates who have a clip of their own there, from what their page holds.
import type { HoneData } from "../../../../src/team/coaching/view";
import { person } from "./model";

export type Moment = {
  game: string;
  /** The second of that game's film. */
  at: number;
  /** The film on screen, where a game has more than one. */
  reel?: string;
  /** The player and clip somebody came here to draw on. */
  ask?: { player: string; clip: string };
};

/** A teammate, and what a send of this moment to them names. */
export type Sendable = {
  player: string;
  name: string;
  number?: string;
  habit: string;
  game: string;
  clip: string;
  sent: boolean;
};

/** Whether anybody is left who does not have the clip yet. */
export const unsent = (players: Sendable[]) => players.some((p) => !p.sent);

export function sendable(data: HoneData, moment: Moment): Sendable[] {
  const self = data.practice.self?.id;
  return (data.evidence?.players ?? []).flatMap(({ id, findings }) => {
    const who = id === self ? undefined : person(data, id);
    if (!who) return [];
    let best: { habit: string; clip: string; off: number } | undefined;
    for (const { key, games } of findings)
      for (const game of games) {
        if (game.id !== moment.game) continue;
        for (const clip of game.clips) {
          const span = clip.replay;
          if (
            !span ||
            moment.at < span.start ||
            moment.at > span.end ||
            (moment.reel && clip.reel && clip.reel !== moment.reel)
          )
            continue;
          // Two clips of one player: the one whose middle is nearest.
          // The one asked for wins over both.
          const off =
            moment.ask?.player === id && moment.ask.clip === clip.id
              ? -1
              : Math.abs((span.start + span.end) / 2 - moment.at);
          if (!best || off < best.off)
            best = { habit: key, clip: clip.id, off };
        }
      }
    if (!best) return [];
    return [
      {
        player: id,
        name: who.name,
        number: who.number,
        habit: best.habit,
        game: moment.game,
        clip: best.clip,
        sent: !!data.sent?.includes(`${id}.${best.clip}`),
      },
    ];
  });
}
