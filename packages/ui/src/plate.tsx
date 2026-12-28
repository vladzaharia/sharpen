import type { CSSProperties, Ref } from "react";
import { initialsOf } from "./initials.js";
import { type Paint, paintColors } from "./paint.js";

export type PlateState =
  "here" | "late" | "out" | "excused" | "asked" | "open" | "unmarked";
export type PlateProps = {
  /** A string, so that "0" and "00" stay apart. Letters fit as well. */
  number?: string | null;
  /** Whose it is. Somebody without a number wears their initials. */
  name?: string | null;
  /** Captain, Alternate or goalie, on a tab at the corner. */
  letter?: "C" | "A" | "G";
  state?: PlateState;
  me?: boolean;
  /** Said on an open plate, such as LW. */
  position?: string;
  team?: Exclude<Paint, string>;
  /** Pixels at the browser's own text size. Without it the plate takes
   * `--plate` of the part it stands in, or 40. */
  size?: number;
  /** Names the plate. Leave it out beside words that say the same. */
  label?: string;
  className?: string;
  ref?: Ref<HTMLSpanElement>;
};

/** Empty room beside a letter's ink, in thousandths of its size. A number is
 * set by its ink, or a 1 would hang to one side. */
const sides: Record<string, readonly [before: number, after: number]> = {
  0: [32, 32],
  1: [50, 19],
  2: [34, 32],
  3: [27, 31],
  4: [15, 16],
  5: [29, 30],
  6: [32, 29],
  7: [18, 18],
  9: [28, 33],
  B: [54, 22],
  C: [36, 32],
  D: [54, 36],
  E: [54, 30],
  F: [54, 17],
  G: [36, 46],
  J: [12, 47],
  K: [54, 4],
  L: [54, 14],
  P: [54, 12],
  R: [54, 10],
};
const nudge = (text: string) => {
  const [before] = sides[text[0] ?? ""] ?? [0, 0];
  const [, after] = sides[text.at(-1) ?? ""] ?? [0, 0];
  return (after - before) / 2000;
};

const signs = {
  late: "M36 31.7V36.2L38.9 38",
  out: "M33.2 33.2 38.8 38.8M38.8 33.2 33.2 38.8",
  excused: "M32.4 36H39.6",
  asked: "M33.9 34.3Q34 32.2 36 32.2T38 34.2Q38 35.4 36 36.4M36 39.3V39.4",
} as const;

/** The face, cut away around each tab, so that a tab sits on any ground. */
function face(tab: boolean, mark: boolean) {
  const top = tab ? "H22.5V6a4 4 0 0 0 4 4H40" : "H32.8A7.2 7.2 0 0 1 40 7.2";
  const foot = mark
    ? "V26.5A9.8 9.8 0 0 0 26.5 40"
    : "V32.8A7.2 7.2 0 0 1 32.8 40";
  return `M7.2 0${top}${foot}H7.2A7.2 7.2 0 0 1 0 32.8V7.2A7.2 7.2 0 0 1 7.2 0Z`;
}

/** Somebody's number. Set `--plate-face` and `--plate-ink` on the part around
 * it to color it, otherwise it follows the ground or the paint. */
export function Plate({
  number,
  name,
  letter,
  state,
  me,
  position,
  team,
  size,
  label,
  className,
  ref,
}: PlateProps) {
  const open = state === "open";
  const worn = (number ?? "").trim();
  const text = open ? (position ?? "") : worn || initialsOf(name ?? "");
  const mark = state && state in signs ? (state as keyof typeof signs) : null;
  const tab = !open && !!letter;
  const long = text.length > 2;
  const full = open ? (long ? 11 : 15.5) : long || !worn ? 18.5 : 25;
  const font = !open && (tab || mark) ? full - 2 : full;
  const middle = mark ? 17.1 : tab ? 18.6 : 20;
  // The numerals are 0.7 of their size tall.
  // A lettered number stands level with the others.
  const center = mark ? 18.8 : 20;
  const colors = team && paintColors(team.team, team.second);
  const style = {
    ...(size && { "--plate": `${size / 16}rem` }),
    ...(colors && {
      "--plate-face": team.deep ? colors.deep : colors.paint,
      "--plate-rim": team.deep ? colors.paint : colors.edge,
      "--plate-ink": team.deep ? colors.paint : colors.ink,
    }),
  } as CSSProperties;
  return (
    <span
      ref={ref}
      className={className ? `ui-plate ${className}` : "ui-plate"}
      data-state={state}
      data-me={me || undefined}
      style={style}
      {...(label
        ? { role: "img", "aria-label": label }
        : { "aria-hidden": true })}
    >
      <svg viewBox="0 0 40 40" aria-hidden="true" focusable="false">
        {open || state === "asked" ? (
          <rect
            className="ui-plate__open"
            x="1.25"
            y="1.25"
            width="37.5"
            height="37.5"
            rx="7"
          />
        ) : null}
        {state === "unmarked" ? (
          <rect
            className="ui-plate__ring"
            x="1"
            y="1"
            width="38"
            height="38"
            rx="6.6"
          />
        ) : (
          !open &&
          state !== "asked" && (
            <path className="ui-plate__face" d={face(tab, !!mark)} />
          )
        )}
        {text ? (
          <text
            className="ui-plate__text"
            x={(middle + nudge(text) * font).toFixed(2)}
            y={(center + font * 0.35).toFixed(2)}
            fontSize={font}
          >
            {text}
          </text>
        ) : (
          !open && (
            <path
              className="ui-plate__none"
              d={`M${middle - 5} ${center}h10`}
            />
          )
        )}
        {tab && (
          <>
            <rect
              className="ui-plate__tab"
              x="25"
              y="-6.5"
              width="17.5"
              height="14"
              rx="3.6"
            />
            <text
              className="ui-plate__letter"
              x={(33.75 + nudge(letter ?? "") * 13.5).toFixed(2)}
              y="5.2"
              fontSize="13.5"
            >
              {letter}
            </text>
          </>
        )}
        {mark && (
          <g className="ui-plate__mark">
            <circle cx="36" cy="36" r="7.5" />
            <path d={signs[mark]} />
          </g>
        )}
        {state === "here" && (
          <g className="ui-plate__mark">
            <circle cx="38.6" cy="36.4" r="7.4" />
            <path d="M35.2 36.7 37.6 39 42 34" />
          </g>
        )}
      </svg>
    </span>
  );
}
