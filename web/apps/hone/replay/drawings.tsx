// What the film needs from the page around it to draw on it and to show what was
// drawn: who is on the team, how one sends, and the drawings not sent yet.
import { createContext, type ReactNode, useContext, useMemo } from "react";
import type { Shape } from "../../../../src/team/coaching/clip-drawing";
import type { ClipCue } from "../../../../src/team/coaching/clip-sends";
import type { ClipMarker, Finding } from "../../../../src/team/coaching/topics";
import type { Surface } from "../review/model";

export type Drawn = {
  surface: Pick<Surface, "data" | "tell" | "busy" | "guild">;
  /** The reader is a Captain or Alternate. */
  staff: boolean;
  /** The game, and the film of it on screen. */
  game?: string;
  reel?: string;
  /** One clip of a review, instead of the game. */
  clip?: string;
  /** A review asked for the tool, for this player's clip. */
  ask?: { player: string; clip: string };
  /** Not sent and not discarded, by film and second. */
  kept?: Map<string, Shape[]>;
};

export const Drawings = createContext<Drawn | undefined>(undefined);

/** The film below is one clip of a review. */
export function OneClip({ id, children }: { id: string; children: ReactNode }) {
  const all = useContext(Drawings);
  const one = useMemo(() => all && { ...all, clip: id }, [all, id]);
  return <Drawings value={one}>{children}</Drawings>;
}

/** Something sent to the reader that this film shows. */
export type Told = {
  cue: ClipCue;
  marker: ClipMarker;
  /** The second the film stops at. Nothing: no drawing, or its moment is gone. */
  at?: number;
};

/** The reader's own findings, as their review holds them. */
export function myFindings(of: Drawn): Finding[] {
  return of.surface.data.evidence?.personal ?? [];
}

export function toldOn(of: Drawn | undefined): Told[] {
  if (!of || (!of.game && !of.clip)) return [];
  const mine = myFindings(of);
  return (of.surface.data.cues ?? []).flatMap((cue) => {
    if (of.clip ? cue.clip !== of.clip : cue.game !== of.game) return [];
    const marker = mine
      .find(({ key }) => key === cue.habit)
      ?.games.find(({ id }) => id === cue.game)
      ?.clips.find(({ id }) => id === cue.clip);
    const span = marker?.replay;
    if (!marker || !span) return [];
    if (of.reel && marker.reel && marker.reel !== of.reel) return [];
    const at = cue.drawing?.at;
    return [
      {
        cue,
        marker,
        ...(at !== undefined && at >= span.start && at <= span.end && { at }),
      },
    ];
  });
}

/** The game's film that a clip sent with a drawing is cut from, where the reader
 * has that film too: only its record says where the ice lies. */
export const groundOf = (of: Drawn | undefined) => {
  if (!of?.clip) return;
  const reel = toldOn(of).find(({ at }) => at !== undefined)?.marker.reel;
  return of.surface.data.replays?.some(({ id }) => id === reel)
    ? reel
    : undefined;
};

/** Less than this after the start of the film there is nothing to run over. */
const FIRST = 0.25;
export const atFirst = (at: number, start: number) => at - start < FIRST;

/** The film was before it and is now at it or just past it: it ran over it. A
 * jump over it is none. A film that starts there has not been before it. */
export const ranOver = (at: number, was: number, now: number, start?: number) =>
  (start !== undefined && atFirst(at, start)
    ? was <= at + 0.001
    : was < at - 0.02) &&
  now >= at - 0.001 &&
  now - was < 1.5;

/** It has it before it again, after a jump back. */
export const ahead = (at: number, was: number | undefined, now: number) =>
  now < at - 0.5 || (was !== undefined && was - now > 0.5 && now <= at + 0.001);

/** How much of each shape is there, `ms` after the film stopped. */
export const drawnBy = (ms: number) => (index: number) =>
  Math.min(1, Math.max(0, (ms - 120 - index * 260) / 420)) ** 0.7;

/** When the last of them is whole. */
export const drawnIn = (shapes: number) => 120 + (shapes - 1) * 260 + 420;
