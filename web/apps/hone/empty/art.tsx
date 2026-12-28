import type { ReactNode } from "react";
import { Styles } from "../../../shell/styles";
import css from "./art.css?url";

/* What stands on a page that has nothing yet: the place itself, close up and unused. The
 * height sets the scale, so each picture goes on past both sides for a wide page. */

const FRAMES = Array.from({ length: 14 }, (_, i) => 58 + (i - 5) * 152);
/** Where the film gave way, from the top edge down. */
const RIP = [
  [330, 30],
  [300, 58],
  [326, 86],
  [286, 116],
  [318, 146],
  [292, 178],
  [314, 206],
  [296, 230],
];

function Film() {
  return (
    <>
      <path data-of="raised" d="M-700 30H1340V230H-700z" />
      <path data-of="holes" d="M-700 44H1340M-700 216H1340" />
      {FRAMES.map((x) => (
        <path key={x} data-of="black" d={`M${x} 60h140v140H${x}z`} />
      ))}
    </>
  );
}

function Strip() {
  return (
    <g data-part="all">
      <Film />
    </g>
  );
}

/** The same strip, torn through one still. It brings its own colors onto the red field. */
export function TornStrip() {
  const edge = RIP.map(([x, y]) => `${x} ${y}`);
  return (
    <>
      <Styles href={css} />
      {/* biome-ignore lint/a11y/noSvgWithoutTitle: hidden from readers. */}
      <svg
        className="hone-art--bare__torn"
        viewBox="0 0 640 260"
        focusable="false"
        aria-hidden
        data-paint
      >
        <defs>
          <clipPath id="hone-torn-left">
            <path d={`M-700 30L${edge.join("L")}L-700 230z`} />
          </clipPath>
          <clipPath id="hone-torn-right">
            <path d={`M1340 30L${edge.join("L")}L1340 230z`} />
          </clipPath>
        </defs>
        <g data-part="left">
          <g clipPath="url(#hone-torn-left)">
            <Film />
          </g>
        </g>
        <g data-part="right">
          <g clipPath="url(#hone-torn-right)">
            <Film />
          </g>
        </g>
      </svg>
    </>
  );
}

/** The blue line as it is after the ice was made: nobody has marked anything on it. */
function BlueLine() {
  return (
    <>
      <path data-of="raised" d="M-700-120H1340V380H-700z" />
      <path
        data-of="cuts"
        d="M-560 60C-400 90-300 30-120 72M-420 236C-300 190-160 250-40 200M-20 62C130 28 240 92 420 40M150 238C300 196 380 252 610 190M480 84C540 70 600 92 680 60M720 230C860 180 940 250 1160 200M860 70C960 30 1060 90 1240 50"
      />
      <path data-of="center" d="M-700 6H1340" />
      {[-240, 164, 476, 880].map((x) => (
        <circle key={x} data-of="red" cx={x} cy="222" r="19" />
      ))}
      <path data-of="blue" data-part="last" d="M-700 104H1340V146H-700z" />
    </>
  );
}

/** A number plate between two others, each without a number. */
function Plates() {
  return (
    <g data-part="all">
      {[-510, -271, 446, 685].map((x) => (
        <g key={x} transform={`translate(${x} 0)`}>
          <path data-of="raised" d="M30 48H226L196 188H0z" />
          <path data-of="line" d="M4 210H150" />
        </g>
      ))}
      <path data-of="steel" d="M236 26H456L420 196H200z" />
      <path data-of="seam" d="M247 40H440L409 182H217z" />
      <path data-of="line" data-part="last" d="M204 222H372" />
    </g>
  );
}

const SHEETS = [-560, -270, 34, 324, 628, 918];

/** The log lies open, ruled and blank, with the pencil on it. */
function Sheet() {
  const rows = [66, 104, 142, 180, 218, 256];
  return (
    <>
      <g data-part="all">
        <path
          data-of="paper"
          d="M34 26H316V380H34zM324 26H606V380H324zM-560 26H-278V380H-560zM-270 26H12V380H-270zM628 26H910V380H628zM918 26H1200V380H918z"
        />
        <path
          data-of="rule"
          d={rows
            .map((y) =>
              SHEETS.map((x) => `M${x + 20} ${y}H${x + 262}`).join(""),
            )
            .join("")}
        />
        <path
          data-of="margin"
          d={SHEETS.map((x) => `M${x + 62} 26V380`).join("")}
        />
      </g>
      <g data-part="last">
        <path data-of="lead" d="M236 170l-34 28 42-10z" />
        <path data-of="wood" d="M236 170l-20 16 28 2 8-10z" />
        <path data-of="pencil" d="M236 170L452 62l12 24L248 194z" />
        <path data-of="black" d="M440 68l12-6 12 24-12 6z" />
      </g>
    </>
  );
}

/** A sheet of drills under its clip, each rink still without a line. */
function Drills() {
  return (
    <>
      <g data-part="all">
        <path
          data-of="paper"
          d="M62 30H578V380H62zM-482 30H34V380H-482zM606 30H1122V380H606z"
        />
        {[-456, -292, -128, 88, 252, 416, 632, 796, 960].map((x) => (
          <g key={x} transform={`translate(${x} 72)`}>
            <rect data-of="rink" width="136" height="86" rx="26" />
            <path data-of="red-line" d="M68 0V86" />
            <path data-of="blue-line" d="M46 0V86M90 0V86" />
            <path data-of="rule" d="M0 108H136M0 130H92M0 152H112" />
          </g>
        ))}
      </g>
      <path
        data-of="steel"
        data-part="last"
        d="M246 12h40a34 26 0 0 1 68 0h40v36H246z"
      />
    </>
  );
}

/** The goal line and the crease before anyone has shot. */
function Crease() {
  return (
    <>
      <path data-of="raised" d="M-700-120H1340V380H-700z" />
      <path
        data-of="cuts"
        d="M-520 60C-400 20-260 90-120 50M-20 40C120 80 180 20 260 44M430 30C520 66 600 20 690 56M760 40C880 90 1000 30 1180 60"
      />
      {/* All of the goal stands inside the band, also where a wide page climbs more. */}
      <g transform="translate(48 -14) scale(0.85)">
        <path
          data-of="crease"
          data-part="last"
          d="M212 176V136C228 44 412 44 428 136V176z"
        />
        <path
          data-of="mesh"
          d="M250 186L270 262H370L390 186M284 186L294 262M320 186V262M356 186L346 262M256 210H384M262 236H378"
        />
        <path data-of="post" d="M246 180L268 266H372L394 180" />
        <path data-of="red" d="M-700 172H1340V186H-700z" />
      </g>
    </>
  );
}

const ART = {
  clips: Strip,
  reviews: BlueLine,
  players: Plates,
  log: Sheet,
  plan: Drills,
  scrimmages: Crease,
};
export type Kind = keyof typeof ART;

/** The picture of an empty page, from edge to edge under its head. */
export function Bare({ of }: { of: Kind }): ReactNode {
  const Art = ART[of];
  return (
    <>
      <Styles href={css} />
      <div className="hone-art--bare" data-of={of} aria-hidden>
        {/* biome-ignore lint/a11y/noSvgWithoutTitle: hidden from readers. */}
        <svg viewBox="0 0 640 260" focusable="false">
          <Art />
        </svg>
      </div>
    </>
  );
}
