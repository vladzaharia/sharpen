import type { ReactNode, Ref } from "react";
import type { CrestTeam } from "../../../../packages/ui/src";
import { contrastingInk } from "../../../../packages/ui/src/palette";
import { interfaceMarkPath } from "../../../../src/core/app-names";
import {
  CardCrest,
  emsOf,
  Lean,
  Letters,
  type Pictures,
  RISE,
  Word,
} from "./card-parts";
import { type CardKind, type Facts, inLines } from "./cards";

export type Shape = "story" | "square";
export const heightOf = (shape: Shape) => (shape === "story" ? 1600 / 9 : 100);

export type CardProps = {
  kind: CardKind;
  facts: Facts;
  pictures: Pictures;
  shape?: Shape;
  /** Whether the pictures name anybody but me. */
  names?: boolean;
  /** While the story counts up to the final. */
  score?: Facts["score"];
  /** While the story plays the night, in percent. */
  now?: number;
  ref?: Ref<SVGSVGElement>;
};
export type Part = Omit<CardProps, "shape" | "ref" | "kind"> & {
  tall: number;
  square: boolean;
  names: boolean;
};

export const MARGIN = 6;
export const marks = {
  ink: interfaceMarkPath("player", "ink"),
  snow: interfaceMarkPath("player", "snow"),
};
/** Everything a picture shows that is not drawn here. */
export type Item = { high: number; draw: (top: number) => ReactNode };
export const wordItem = (word: string, size: number, part = "word"): Item => ({
  // A tail like the one of "points" stays off the line under it.
  high: size * (/[gjpqy]/.test(word) ? 0.9 : 0.8),
  draw: (top) => (
    <g data-part={part}>
      <Word x={MARGIN} top={top} size={size}>
        {word}
      </Word>
    </g>
  ),
});
export const lineItem = (parts: string[]): Item => {
  const size = 6.2;
  const lines = inLines(parts.filter(Boolean), 88 / size, (line) =>
    emsOf(line, "line"),
  );
  return {
    high: lines.length * size * 1.1,
    draw: (top) => (
      <g data-part="line">
        {lines.map((line, index) => (
          <Lean key={line} x={MARGIN} y={top + size * 1.1 * (index + 0.5)}>
            <Letters
              type="line"
              size={Math.min(size, 88 / emsOf(line, "line"))}
              y={size * 0.334}
            >
              {line}
            </Letters>
          </Lean>
        ))}
      </g>
    ),
  };
};
export const signItem = (
  team: CrestTeam,
  date: string,
  part: Part,
  fill: string,
): Item => {
  const mark = part.pictures.get(
    contrastingInk(fill) === "#fff" ? marks.snow : marks.ink,
  );
  return {
    high: 9,
    draw: (top) => (
      <g data-part="sign">
        <Lean x={MARGIN} y={top + 4.5}>
          <CardCrest
            team={team}
            pictures={part.pictures}
            x={0}
            y={-4.5}
            size={9}
          />
          <Letters type="sign" size={4.6} x={11} y={1.54}>
            {date}
          </Letters>
          {mark && (
            <image href={mark} x={81.4} y={-3.3} width={6.6} height={6.6} />
          )}
        </Lean>
      </g>
    ),
  };
};

/** The lower part of a picture. What it says stands on its lower edge. */
export function footOf(
  items: Item[],
  {
    tall,
    pad,
    gap,
    least = 0,
    bottom = 5,
  }: {
    tall: number;
    pad: number;
    gap: number;
    least?: number;
    bottom?: number;
  },
) {
  const said =
    items.reduce((sum, { high }) => sum + high, 0) + gap * (items.length - 1);
  const top = tall - Math.max(least, pad + said + bottom);
  return {
    top,
    draw: ({ fill, ink }: { fill: string; ink: string }) => {
      let y = tall - bottom - said;
      return (
        <g data-part="foot" fill={ink}>
          <path d={`M0 ${top + RISE}L100 ${top}V${tall + 5}H0Z`} fill={fill} />
          {items.map(({ high, draw }, index) => {
            const at = y;
            y += high + gap;
            // biome-ignore lint/suspicious/noArrayIndexKey: the lines never change places.
            return <g key={index}>{draw(at)}</g>;
          })}
        </g>
      );
    },
  };
}
