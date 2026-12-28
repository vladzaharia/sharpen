import type { ReactNode } from "react";

// What stands on the ice line of an empty page, by the hand of the doors: flat and
// filled, in black with a white edge, with the one amber. Each for one page only.

/** No subs: nobody on the bench, and its gate is open. */
const bench = (
  <>
    <path data-part="ink" d="M46 -190h16V-60H46zM298 -190h16V-60h-16z" />
    <path data-part="ink" d="M-14 -238H374v22H-14zM-14 -206H374v22H-14z" />
    <path data-part="ink" d="M112 -72h16V0h-16zM232 -72h16V0h-16z" />
    <path data-part="sun" d="M60 -92H300v20H60z" />
    <path data-part="mark" d="M60 -92H300M60 -72H300" />
    <path data-part="ink" d="M-14 -140H92V0H-14z" />
    <path data-part="sun" d="M-14 -24H92V0H-14z" />
    <path data-part="snow" d="M-20 -154H98v16H-20z" />
    <path data-part="ink" d="M268 -140H374V0H268z" />
    <path data-part="sun" d="M268 -24H374V0H268z" />
    <path data-part="snow" d="M262 -154H380v16H262z" />
    <g data-part="gate">
      <path data-part="ink" d="M268 -146L352 -166V18L268 0z" />
      <path data-part="sun" d="M268 -24L352 -12V18L268 0z" />
      <path data-part="snow" d="M264 -156L356 -178v18L264 -140z" />
      <path data-part="mark" d="M284 -118l20 -3M284 -48l20 1" />
      <path data-part="latch" d="M334 -112v34" />
    </g>
  </>
);

const bottle = (x: number, part: "ink" | "cloth") => (
  <>
    <path data-part={part} d={`M${x - 23} -60V-176q0 -20 23 -20t23 20V-60z`} />
    {part === "cloth" ? (
      <path data-part="band" d={`M${x - 23} -160h46v14h-46z`} />
    ) : (
      <path data-part="mark" d={`M${x - 11} -160h22M${x - 11} -146h22`} />
    )}
    <path data-part="ink" d={`M${x - 7} -236h14v22h-14z`} />
    <path data-part="lid" d={`M${x - 19} -194v-12q0 -8 8 -8h22q8 0 8 8v12z`} />
  </>
);

/** No duties: the crate is packed, bottles in it and a towel over its edge. */
const crate = (
  <>
    {bottle(60, "ink")}
    {bottle(114, "cloth")}
    {bottle(232, "ink")}
    <g data-part="loose">{bottle(168, "ink")}</g>
    <path data-part="ink" d="M18 -136H342L332 0H28z" />
    <path data-part="sun" d="M18 -136H342l-2 32H20z" />
    <path data-part="grip" d="M120 -120h60" />
    <path
      data-part="mark"
      d="M42 -88h52l2 28H44zM114 -88h52v28h-52zM186 -88h52v28h-52zM45 -44h51l2 28H47zM115 -44h51v28h-51zM186 -44h51v28h-51z"
    />
    <path data-part="cloth" d="M266 -150h52q10 0 11 10l9 116h-60z" />
    <path data-part="cloth" d="M252 -138q0 -12 12 -12h46q10 0 10 10V-40h-68z" />
    <path data-part="band" d="M252 -84h68v9h-68zM252 -68h68v9h-68z" />
  </>
);

const cup = (x: number, y: number) => (
  <g key={`${x} ${y}`} transform={`translate(${x} ${y})`}>
    <path data-part="ink" d="M-21 -46H21L15 0H-15z" />
    <path data-part="sun" d="M-19 -32H19L16.500 -12H-16.500z" />
    <path data-part="snow" d="M-25 -54H25v10H-25z" />
  </g>
);

/** No team events: the cups stand ready, and a puck to shoot them down with. */
const table = (
  <>
    <path data-part="rim" d="M58 -92L118 0M118 -92L58 0" />
    <path data-part="leg" d="M58 -92L118 0M118 -92L58 0" />
    <path data-part="rim" d="M242 -92L302 0M302 -92L242 0" />
    <path data-part="leg" d="M242 -92L302 0M302 -92L242 0" />
    {[
      [62, -112],
      [116, -112],
      [170, -112],
      [89, -166],
      [143, -166],
      [116, -220],
    ].map(([x = 0, y = 0]) => cup(x, y))}
    <path data-part="ink" d="M-6 -112H366v24H-6z" />
    <g data-part="puck">
      <rect data-part="ink" x="256" y="-144" width="84" height="28" rx="8" />
      <path data-part="mark" d="M273 -134v8M291 -134v8M305 -134v8M323 -134v8" />
    </g>
  </>
);

/** No open suspensions: the box is empty, and its door stands open. */
const box = (
  <>
    <path data-part="glass" d="M4 -226H122V-122H4z" />
    <path
      data-part="ink"
      d="M-4 -238H130v14H-4zM-4 -226h12V-122H-4zM118 -226h12V0h-12z"
    />
    <path data-part="ink" d="M-14 -122H122V0H-14z" />
    <path data-part="sun" d="M-14 -24H122V0H-14z" />
    <path data-part="snow" d="M-20 -134H128v14H-20z" />
    <path data-part="ink" d="M150 -52h14V0h-14zM216 -52h14V0h-14z" />
    <path data-part="sun" d="M136 -68H244v18H136z" />
    <path data-part="ink" d="M246 -238h14V0h-14z" />
    <g data-part="gate">
      <path data-part="glass" d="M262 -222L354 -240V-134L262 -122z" />
      <path data-part="mark" d="M262 -222L354 -240V-134" />
      <path data-part="ink" d="M260 -124L358 -138V18L260 0z" />
      <path data-part="sun" d="M260 -24L358 -10V18L260 0z" />
      <path data-part="snow" d="M256 -134L362 -150v16L256 -118z" />
      <path data-part="latch" d="M336 -100v34" />
    </g>
  </>
);

const ART = { bench, box, crate, table } satisfies Record<string, ReactNode>;
export type EmptyArtName = keyof typeof ART;

export const EmptyArt = ({ of }: { of: EmptyArtName }) => (
  <svg
    className="rally-team-field__art"
    viewBox="-20 -250 400 256"
    data-paint="black"
    aria-hidden="true"
  >
    <path data-part="floor" d="M-2000 0H2000v6H-2000z" />
    {ART[of]}
  </svg>
);
