import { createContext, memo, useContext } from "react";
import {
  type SweaterColors,
  sweaterKit,
} from "../../../../packages/ui/src/ice";
import type { Point, Scene } from "../../../../src/training/motion";

import { leadOf, round } from "./geometry";
import { article, asYou } from "./you";

export type Jerseys = {
  /** The reader's number, on the sweater of the one who learns. */
  self?: string;
  /** Whose sweater the reader wears: a letter, or the one who learns. Nobody's
   * for a coach. */
  you?: string | true;
  assigned?: Record<string, string | undefined>;
};
export const DrillJerseys = createContext<Jerseys>({});

// A sign denotes the opposing team in the authored tracks. Never borrow a
// teammate's identity for an opponent or infer the number of an unfilled role.
export function markerNumber(scene: Scene, id: string, kit: Jerseys) {
  if (id === "p" || id.startsWith("-")) return;
  const value = kit.assigned
    ? kit.assigned[id]
    : id === leadOf(scene)
      ? kit.self
      : undefined;
  return value?.trim().match(/^#?(\d{1,3})$/)?.[1];
}
/** The letter the reader is on this ice. */
export function readerOf(scene: Scene, kit: Jerseys) {
  if (typeof kit.you === "string") return kit.you;
  if (kit.assigned) return;
  return kit.you || kit.self !== undefined ? leadOf(scene) : undefined;
}
/** Words name a player as the sweater does: by number, or else by letter. The
 * reader is you. */
export function rinkCue(text: string, scene: Scene, kit: Jerseys) {
  const you = readerOf(scene, kit);
  const own = you && Object.hasOwn(scene.tracks, you) ? asYou(text, you) : text;
  return own.replace(/\b[A-Z]\d?\b/g, (id, at: number) => {
    if (!Object.hasOwn(scene.tracks, id) || article.test(own.slice(at)))
      return id;
    const number = markerNumber(scene, id, kit);
    return number ? `#${number}` : id;
  });
}
export function useJerseys() {
  return useContext(DrillJerseys);
}

export type Team = "focus" | "teammate" | "opponent";
/** The reader wears the color of the one who learns, whoever they are now. */
export function side(scene: Scene, id: string, kit: Jerseys = {}): Team {
  if (id.startsWith("-")) return "opponent";
  const you = kit.you === true ? undefined : kit.you;
  const own = you && scene.tracks[you] ? you : scene.focus;
  return id === own || own === "p" ? "focus" : "teammate";
}
const palette = {
  focus: { fabric: "#16e4c6", ink: "#042c35", trim: "#064957" },
  teammate: { fabric: "#164e76", ink: "#ffffff", trim: "#92d9f8" },
  opponent: { fabric: "#fff5ef", ink: "#712037", trim: "#ae3249" },
};

// Upright numerals stay readable while the direction indicator turns. The
// yoke, striped sleeves and hem distinguish a sweater even in a tiny preview.
export const Sweater = memo(function Sweater({
  team,
  label,
  goalie,
  colors,
}: {
  team: Team;
  label?: string;
  goalie?: boolean;
  colors?: SweaterColors;
}) {
  const kit = colors && sweaterKit(colors);
  const { fabric, ink, trim } = kit
    ? { fabric: kit.body, ink: kit.number, trim: kit.stripe }
    : palette[team];
  const long = label && label.length > 2;
  return (
    <g data-jersey={team} strokeLinejoin="round" strokeLinecap="round">
      {goalie && (
        <g fill="#fcfdff" stroke="#182e3a" strokeWidth={1.8}>
          <rect x={-15} y={11} width={12} height={13} rx={2} />
          <rect x={3} y={11} width={12} height={13} rx={2} />
          <path d="M-13 18h8M5 18h8" stroke={trim} strokeWidth={3} />
        </g>
      )}
      <path
        d="M-6-19 Q0-15 6-19 L16-15 Q18-14 19-11 L25 5 17 9 14 2 15 18H-15L-14 2-17 9-25 5-19-11Q-18-14-16-15Z"
        fill={fabric}
        stroke="#112c38"
        strokeWidth={2.25}
      />
      <path
        d="M-6-18Q0-11 6-18M-15-14L-12-11M15-14L12-11"
        fill="none"
        stroke={trim}
        strokeWidth={3}
      />
      <path
        d="M-22 1l6 3M22 1l-6 3M-13.6 13H13.6"
        fill="none"
        stroke={trim}
        strokeWidth={3.2}
        strokeLinecap="butt"
      />
      <path d="M-20-4l5 2M20-4l-5 2" stroke={trim} strokeWidth={1.65} />
      {label && (
        <text
          x={0}
          y={long ? 5.8 : 7.4}
          fill={ink}
          stroke="none"
          fontFamily="var(--body)"
          fontWeight={850}
          fontSize={long ? 15 : 21}
          textLength={label.length > 1 ? 24 : undefined}
          lengthAdjust="spacingAndGlyphs"
          textAnchor="middle"
        >
          {label}
        </text>
      )}
    </g>
  );
});

export function JerseyKey({
  team,
  colors,
  letter,
  number,
  goalie,
}: {
  team: Team;
  letter?: string;
  colors?: SweaterColors;
  number?: string;
  goalie?: boolean;
}) {
  return (
    <svg
      className="hone-kit"
      aria-hidden="true"
      viewBox="-28 -23 56 50"
      width={30}
      height={27}
    >
      <Sweater
        team={team}
        label={number ?? letter}
        goalie={goalie}
        colors={colors}
      />
    </svg>
  );
}

export const Skater = memo(function Skater({
  id,
  team,
  number,
  size = 1,
  offset,
  facing,
}: {
  id: string;
  team: Team;
  size?: number;
  number?: string;
  offset?: Point;
  facing?: number;
}) {
  const [x, y] = offset ?? [0, 0];
  const label = number ?? id.replace(/^-/, "");
  return (
    <>
      {offset && (
        <g fill="#132e3b" stroke="#132e3b">
          <path d={`M0 0L${x} ${y}`} strokeWidth={2.6} />
          <circle r={3.4} stroke="#fff" strokeWidth={1.2} />
        </g>
      )}
      <g transform={`translate(${x} ${y})`}>
        <g transform={`scale(${size})`}>
          <Sweater team={team} label={label} goalie={id === "G"} />
        </g>
        {facing !== undefined && (
          <path
            d={`M${24 * size}-9 ${24 * size + 15} 0 ${24 * size} 9 ${24 * size + 3} 0Z`}
            fill="#122e3e"
            stroke="#fff"
            strokeWidth={1.7}
            transform={`rotate(${round(facing)})`}
          />
        )}
      </g>
    </>
  );
});
