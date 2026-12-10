import type { CSSProperties } from "react";
import "./css/data.css";

/** Seven-segment numerals for a game time or a score. Never for a jersey number. */
export const SEGMENTS: Record<string, string> = {
  "0": "abcdef",
  "1": "bc",
  "2": "abged",
  "3": "abgcd",
  "4": "fgbc",
  "5": "afgcd",
  "6": "afgedc",
  "7": "abc",
  "8": "abcdefg",
  "9": "abcdfg",
};

// Which neighbouring segments decide whether a segment end is mitred.
const NEIGHBOURS: Record<string, string> = {
  al: "f",
  ar: "b",
  dl: "e",
  dr: "c",
  gl: "fe",
  gr: "bc",
  bt: "a",
  bb: "gc",
  ct: "gb",
  cb: "d",
  ft: "a",
  fb: "ge",
  et: "gf",
  eb: "d",
};

/** The lit segments of one digit, in drawing order. Unlit segments are never drawn. */
export function litSegments(digit: string): string[] {
  return [...(SEGMENTS[digit] ?? "")];
}

const num = (value: number) => String(Math.round(value * 100) / 100);

/** One path per lit segment of a digit, offset by x0. */
export function digitPaths(digit: string, x0: number): string[] {
  const on = SEGMENTS[digit] ?? "";
  const meets = (segment: string, end: string) =>
    [...(NEIGHBOURS[segment + end] ?? "")].some((n) => on.includes(n));
  return litSegments(digit).map((segment) => {
    let points: [number, number][];
    if ("adg".includes(segment)) {
      const y = segment === "a" ? 0 : segment === "g" ? 22.5 : 45;
      const left: [number, number][] = meets(segment, "l")
        ? [
            [12.5, y + 11],
            [7, y + 5.5],
            [12.5, y],
          ]
        : [
            [0, y + 11],
            [0, y],
          ];
      const right: [number, number][] = meets(segment, "r")
        ? [
            [25.5, y],
            [31, y + 5.5],
            [25.5, y + 11],
          ]
        : [
            [38, y],
            [38, y + 11],
          ];
      points = [...left, ...right];
    } else {
      const dx = "bc".includes(segment) ? 27 : 0;
      let top: [number, number][];
      let bottom: [number, number][];
      if ("bf".includes(segment)) {
        top = meets(segment, "t")
          ? [
              [0, 12.5],
              [5.5, 7],
              [11, 12.5],
            ]
          : [
              [0, 0],
              [11, 0],
            ];
        bottom = meets(segment, "b")
          ? [
              [11, 21],
              [5.5, 26.5],
              [0, 21],
            ]
          : [
              [11, 28],
              [0, 28],
            ];
      } else {
        top = meets(segment, "t")
          ? [
              [0, 35],
              [5.5, 29.5],
              [11, 35],
            ]
          : [
              [0, 28],
              [11, 28],
            ];
        bottom = meets(segment, "b")
          ? [
              [11, 43.5],
              [5.5, 49],
              [0, 43.5],
            ]
          : [
              [11, 56],
              [0, 56],
            ];
      }
      points = [...top, ...bottom].map(([x, y]) => [x + dx, y]);
    }
    return `M${points.map(([x, y]) => `${num(x + x0)} ${num(y)}`).join("L")}Z`;
  });
}

/** Paths for a whole value ("10:15", "5-3") and the width they take. A 1 is narrow. Characters other than digits, ":" and "-" are skipped. */
export function segmentLayout(text: string): {
  width: number;
  paths: string[];
} {
  const paths: string[] = [];
  let x = 0;
  let previous = "";
  for (const ch of text) {
    if (!/[0-9:-]/.test(ch)) continue;
    if (previous) x += ch === "-" || previous === "-" ? 12 : 10;
    if (ch === ":") {
      paths.push(`M${num(x)} 12.3h9v9h-9Z`, `M${num(x)} 34.7h9v9h-9Z`);
      x += 9;
    } else if (ch === "-") {
      paths.push(`M${num(x)} 22.5h22v11h-22Z`);
      x += 22;
    } else if (ch === "1") {
      paths.push(...digitPaths(ch, x - 27));
      x += 11;
    } else {
      paths.push(...digitPaths(ch, x));
      x += 38;
    }
    previous = ch;
  }
  return { width: x, paths };
}

export type SegmentSize = "hero" | "compact";

function Digits({ text }: { text: string }) {
  const { width, paths } = segmentLayout(text);
  return (
    <svg
      viewBox={`0 0 ${num(width)} 56`}
      aria-hidden="true"
      focusable="false"
      style={{ "--seg-ratio": num(width / 56) } as CSSProperties}
    >
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** A game time such as "10:15", with a small period beside it. */
export function SegmentTime({
  time,
  period,
  size = "hero",
}: {
  time: string;
  period?: "AM" | "PM";
  size?: SegmentSize;
}) {
  return (
    <span
      className={`nr-seg nr-seg--${size}`}
      role="img"
      aria-label={period ? `${time} ${period}` : time}
    >
      <Digits text={time} />
      {period ? <small aria-hidden="true">{period}</small> : null}
    </span>
  );
}

/** A score such as 5-3. */
export function SegmentScore({
  home,
  away,
  size = "hero",
}: {
  home: number;
  away: number;
  size?: SegmentSize;
}) {
  return (
    <span
      className={`nr-seg nr-seg--${size}`}
      role="img"
      aria-label={`${home} to ${away}`}
    >
      <Digits text={`${home}-${away}`} />
    </span>
  );
}
