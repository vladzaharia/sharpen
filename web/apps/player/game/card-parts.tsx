import type { CSSProperties, ReactNode } from "react";
import type { CrestTeam } from "../../../../packages/ui/src";
import { ICE as RINK } from "../../../../packages/ui/src/ice";
import { paintColors } from "../../../../packages/ui/src/paint";
import {
  contrast,
  contrastingInk,
  isColor,
  mix,
} from "../../../../packages/ui/src/palette";
import { SweaterBack } from "../../../../packages/ui/src/sweater";
import { clothOf } from "../shared";
import type { GoalStep } from "./goals";
import { leadOf } from "./lead";

/* A picture is drawn 100 wide, so every measure here is a percent of its width. */

/** Five degrees, as everything leans here. */
export const TAN = Math.tan((5 * Math.PI) / 180);
export const RISE = 100 * TAN;
export const ICE = "#f3f7f8";
export const INK = "#04182e";
/** Our lead on the ice. */
export const LEAD = "#7fd6f7";
/** The colours of the ice the goals are drawn on, the same in every theme. */
export const iceColors = {
  "--ice-face": ICE,
  "--ice-ink": RINK.ink,
  "--ice-lead": LEAD,
  "--rink-blue": RINK.blue,
  "--rink-red": RINK.red,
};
const STEEL = "#2b323a";

const TYPES = {
  word: { fontWeight: 900, fontStretch: "62%", letterSpacing: "-.014em" },
  line: { fontWeight: 800, fontStretch: "78%", letterSpacing: "-.01em" },
  sign: { fontWeight: 750, fontStretch: "84%" },
  digits: { fontWeight: 850, fontStretch: "78%" },
  tight: { fontWeight: 850, fontStretch: "74%" },
} satisfies Record<string, CSSProperties>;
type TypeName = keyof typeof TYPES;

const styleOf = (type: TypeName): CSSProperties => ({
  fontFamily: "Archivo, sans-serif",
  whiteSpace: "pre",
  ...TYPES[type],
});

const known = new Map<string, number>();
/** The width of a text in ems. Ask only once the font is there. */
export function emsOf(text: string, type: TypeName): number {
  const key = `${type} ${text}`;
  const before = known.get(key);
  if (before) return before;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "text");
  svg.style.cssText = "position:fixed;visibility:hidden;width:0;height:0";
  Object.assign(line.style, styleOf(type), { fontSize: "100px" });
  line.textContent = text;
  svg.appendChild(line);
  document.body.appendChild(svg);
  const width = line.getComputedTextLength() / 100;
  svg.remove();
  if (width) known.set(key, width);
  return width || text.length / 2;
}

export function Letters({
  type,
  size,
  children,
  ...place
}: {
  type: TypeName;
  size: number;
  x?: number;
  y?: number;
  fill?: string;
  textAnchor?: "middle" | "end";
  children: ReactNode;
}) {
  return (
    <text {...place} style={{ ...styleOf(type), fontSize: `${size}px` }}>
      {children}
    </text>
  );
}

/** Whatever is in it rises to the right from this point on. */
export function Lean({
  x,
  y,
  children,
}: {
  x: number;
  y: number;
  children: ReactNode;
}) {
  return (
    <g transform={`translate(${x.toFixed(3)} ${y.toFixed(3)}) skewY(-5)`}>
      {children}
    </g>
  );
}

/** What a poster word is as high as: 0.8 of its size. */
export const sizeOf = (word: string, fit: number, most = 60) =>
  Math.min(most, fit / emsOf(word, "word"));
export function Word({
  x,
  top,
  size,
  fill,
  children,
}: {
  x: number;
  top: number;
  size: number;
  fill?: string;
  children: string;
}) {
  return (
    <Lean x={x} y={top + size * 0.8}>
      <Letters
        type="word"
        size={size}
        x={-0.02 * size}
        y={-0.066 * size}
        fill={fill}
      >
        {children}
      </Letters>
    </Lean>
  );
}

/** The colors a team's picture stands on. A dark team's own color is its deep one, so its light
 * one is that of the lead. */
export function groundsOf(team: CrestTeam) {
  const color = isColor(team.colour) ? team.colour : STEEL;
  const own = paintColors(color);
  const light = contrast(color, own.deep) >= 1.6 ? color : LEAD;
  return {
    light: { fill: light, ink: light === LEAD ? INK : paintColors(light).ink },
    deep: { fill: own.deep, ink: mix(light, "#ffffff", 0.66) },
    board: { fill: color, ink: own.ink },
  };
}
export function theirGround(team: CrestTeam, ours: string) {
  const color = isColor(team.colour) ? team.colour : STEEL;
  const fill = contrast(color, ours) < 1.15 && color !== STEEL ? STEEL : color;
  return { fill, ink: paintColors(fill).ink };
}

/** Pictures by their address, read before anything is drawn. */
export type Pictures = Map<string, string>;

/** The logo without a frame, or the letters of a team that has none. */
export function CardCrest({
  team,
  pictures,
  x,
  y,
  size,
}: {
  team: CrestTeam;
  pictures: Pictures;
  x: number;
  y: number;
  size: number;
}) {
  const logo = pictures.get(team.logoUrl ?? "");
  if (logo) return <image href={logo} x={x} y={y} width={size} height={size} />;
  const color = isColor(team.colour) ? team.colour : STEEL;
  const letters = team.name
    .trim()
    .split(/\s+/)
    .map((word) => Array.from(word)[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
  return (
    <svg x={x} y={y} width={size} height={size} viewBox="0 0 40 40" aria-hidden>
      <path
        d="M3 3H37V23Q37 32 20 39Q3 32 3 23Z"
        fill={color}
        stroke={contrastingInk(color)}
        strokeWidth="1.5"
      />
      <Letters
        type="tight"
        size={letters.length > 1 ? 18 : 22}
        x={20}
        y={26}
        textAnchor="middle"
        fill={contrastingInk(color)}
      >
        {letters}
      </Letters>
    </svg>
  );
}

export function CardSweater({
  x,
  y,
  size,
  ink = INK,
  color,
  ...written
}: {
  x: number;
  y: number;
  size: number;
  /** Of its outline. */
  ink?: string;
  color?: string | null;
  number?: string | null;
  name?: string;
}) {
  return (
    <svg
      x={x}
      y={y}
      width={size}
      height={size}
      viewBox="0 0 200 200"
      overflow="visible"
      aria-hidden
      style={{ "--ink": ink } as CSSProperties}
    >
      <SweaterBack {...written} colors={clothOf(color ?? undefined)} />
    </svg>
  );
}

/** The digits of the clock, `wide` each. */
export function Lamps({
  goals,
  x,
  y,
  wide,
}: {
  goals: number;
  /** Its middle. */
  x: number;
  y: number;
  wide: number;
}) {
  const digits = String(goals);
  const written = {
    x,
    // A digit is 704 wide and 896 high in an em of 1152.
    y: y + (wide * 896) / 704,
    textAnchor: "middle" as const,
    style: {
      fontFamily: '"Sharpen Clock Plain"',
      fontSize: `${(wide * 1152) / 704}px`,
    },
  };
  return (
    <>
      <text {...written} opacity="0.05">
        {digits.replace(/\d/g, "8")}
      </text>
      <text {...written}>{digits}</text>
    </>
  );
}

/** The ice with the lead of the night as steps. `unit` is one pixel of the page. */
export function LeadArt({
  steps,
  us,
  them,
  pictures,
  top,
  unit,
  sheet,
  step,
  line,
  height,
  label,
  now = 100,
  names = true,
}: {
  steps: GoalStep[];
  us: CrestTeam;
  them: CrestTeam;
  pictures: Pictures;
  /** Where the right end of its upper edge stands. */
  top: number;
  unit: number;
  /** From the upper edge to the highest step. */
  sheet: number;
  step: number;
  /** How thick the edge of the lead is. */
  line: number;
  height: number;
  label: { top: number; size: number };
  /** How much of the night has been played, in percent. */
  now?: number;
  /** Without them, only my own sweater has a number. */
  names?: boolean;
}) {
  const { at, height: high, under, level, fit } = leadOf(steps);
  const y = (goals: number) => sheet + (high - goals) * step;
  const seen = Math.max(0.01, now);
  const edge = `M0 ${(high - under) * step}${level
    .map((goals, index) => `H${at[index]}V${(high - goals) * step}`)
    .join("")}H100`;
  return (
    <Lean x={0} y={top + RISE}>
      <rect width="100" height={height} fill={ICE} />
      {["1st", "2nd", "3rd"].map((name, third) => {
        const x = (88 / 3) * third;
        return (
          <g key={name} fill="#1c50a8">
            {third > 0 && (
              <rect x={x - 3.5 * unit} width={7 * unit} height={height} />
            )}
            <Letters
              type="digits"
              size={label.size}
              x={x + 16 * unit}
              y={label.top + label.size * 0.834}
            >
              {name}
            </Letters>
          </g>
        );
      })}
      <svg
        y={sheet - 5}
        width={seen}
        height={high * step + 10}
        viewBox={`0 -5 ${seen} ${high * step + 10}`}
        overflow="hidden"
        aria-hidden
      >
        <path d={`${edge}V${(high - under) * step}H0Z`} fill={LEAD} />
        <path d={edge} fill="none" stroke={INK} strokeWidth={line} />
      </svg>
      <rect
        y={y(under) - 1.5 * unit}
        width="100"
        height={3 * unit}
        fill="#cf1f32"
      />
      {steps.map((goal, index) => {
        const x = at[index] ?? 0;
        if (x > now) return null;
        const stand = y(level[index] ?? 0);
        const score = goal.score.join("–");
        const small = unit * fit;
        return (
          <g
            key={goal.key}
            data-goal={goal.ours ? "ours" : "theirs"}
            transform={`translate(${x} ${stand})`}
          >
            {goal.ours ? (
              <>
                <g data-hop>
                  <CardSweater
                    x={-small}
                    y={-47 * small}
                    size={46 * small}
                    number={
                      names || goal.ours.mine ? goal.ours.numeral : undefined
                    }
                    color={us.colour}
                  />
                </g>
                <Letters
                  type="digits"
                  size={17 * small}
                  x={9 * small}
                  y={20 * small}
                  fill={INK}
                >
                  {score}
                </Letters>
              </>
            ) : (
              <>
                <g data-hop>
                  <CardCrest
                    team={them}
                    pictures={pictures}
                    x={4 * small}
                    y={2 * small}
                    size={28 * small}
                  />
                </g>
                <Letters
                  type="digits"
                  size={17 * small}
                  x={6 * small}
                  y={-7 * small}
                  fill={INK}
                >
                  {score}
                </Letters>
              </>
            )}
          </g>
        );
      })}
    </Lean>
  );
}
