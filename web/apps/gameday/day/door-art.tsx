import type { ReactNode } from "react";

// What stands on the ice line of a door. Flat and filled, in black with a white
// edge as the scenes of the error pages are, each for one thing only.

/** Signed out: the locker is shut. */
const locker = (
  <>
    <path className="rally-day__ink" d="M64 -272H262V0H64z" />
    <path
      className="rally-day__mark"
      d="M163 -262V-10M88 -236h48M88 -218h48M88 -200h48M190 -236h48M190 -218h48M190 -200h48"
    />
    <path className="rally-day__sun" d="M64 -22H262V0H64z" />
    <path className="rally-day__mark" d="M147 -118v-16q0 -18 18 -18t18 18v16" />
    <rect
      className="rally-day__sun"
      x="134"
      y="-120"
      width="62"
      height="50"
      rx="7"
    />
    <path className="rally-day__key" d="M165 -102v14" />
    <path className="rally-day__rim" d="M300 -284l24 264q1 12 -10 12h-46" />
    <path className="rally-day__stick" d="M300 -284l24 264q1 12 -10 12h-46" />
  </>
);

/** No teams: a sweater without a crest on the hook. */
const sweater = (
  <>
    <path className="rally-day__ink" d="M24 -286H366v16H24z" />
    <path
      className="rally-day__mark"
      d="M62 -270v18q0 12 12 12M310 -270v18q0 12 12 12"
    />
    <path
      className="rally-day__hook"
      d="M186 -270v20q0 10 -10 12l-46 22M186 -240l56 24"
    />
    <path
      className="rally-day__cloth"
      d="M138 -222L92 -204 38 -84l44 20 30 -52V-14H260V-116l30 52 44 -20 -54 -120 -46 -18q-48 26 -96 0z"
    />
    <path
      className="rally-day__band"
      d="M112 -56H260v20H112zM50 -110l44 20 -8 17 -44 -20zM322 -110l-44 20 8 17 44 -20z"
    />
    <circle className="rally-day__open" cx="186" cy="-128" r="36" />
  </>
);

/** Rally is off: the switch is down and the plug is out. */
const lever = (
  <>
    <path
      className="rally-day__rim"
      d="M80 -70H34q-22 0 -22 22v20q0 18 -18 18h-40"
    />
    <path
      className="rally-day__cord"
      d="M80 -70H34q-22 0 -22 22v20q0 18 -18 18h-40"
    />
    <path
      className="rally-day__ink"
      d="M-46 -24h-26q-10 0 -10 10t10 10h26zM-104 -22h22v5h-22zM-104 -11h22v5h-22z"
    />
    <path className="rally-day__ink" d="M84 -18h26V0H84zM260 -18h26V0h-26z" />
    <rect
      className="rally-day__ink"
      x="66"
      y="-268"
      width="238"
      height="250"
      rx="10"
    />
    <path className="rally-day__mark" d="M88 -246H282V-40H88z" />
    <circle className="rally-day__out" cx="122" cy="-212" r="13" />
    <circle className="rally-day__out" cx="248" cy="-212" r="13" />
    <path className="rally-day__slot" d="M185 -204V-78" />
    <path className="rally-day__arm" d="M185 -156V-96" />
    <rect
      className="rally-day__sun"
      x="142"
      y="-104"
      width="86"
      height="36"
      rx="9"
    />
  </>
);

/** No game to come: the ice machine has the ice for itself. */
const machine = (
  <>
    <path className="rally-day__wet" d="M-2000 -9H40V0H-2000z" />
    <path className="rally-day__ink" d="M2 -66H52V-6H2z" />
    <path className="rally-day__sun" d="M2 -20H52V-6H2z" />
    <path className="rally-day__ink" d="M34 -222H182l22 26V-52H34z" />
    <path
      className="rally-day__snow"
      d="M44 -222q28 -30 58 -14 30 -22 74 14z"
    />
    <path className="rally-day__sun" d="M34 -128H204v20H34z" />
    <path
      className="rally-day__ink"
      d="M204 -78V-126h14v-44h16v50h84q24 0 24 24v52H204z"
    />
    <path className="rally-day__rim" d="M274 -122l-14 -40M242 -168l36 12" />
    <path className="rally-day__wheel" d="M274 -122l-14 -40M242 -168l36 12" />
    <path className="rally-day__sun" d="M318 -100h24v22h-24z" />
    <path className="rally-day__ink" d="M34 -66H342v28H34z" />
    <circle className="rally-day__ink" cx="104" cy="-34" r="34" />
    <circle className="rally-day__ink" cx="276" cy="-34" r="34" />
    <circle className="rally-day__sun" cx="104" cy="-34" r="13" />
    <circle className="rally-day__sun" cx="276" cy="-34" r="13" />
  </>
);

const DOORS = { locker, sweater, lever, machine } satisfies Record<
  string,
  ReactNode
>;
export type Door = keyof typeof DOORS;

export const DoorArt = ({ door }: { door: Door }) => (
  <svg
    viewBox="0 -300 360 300"
    preserveAspectRatio="xMaxYMax meet"
    data-paint="black"
    aria-hidden="true"
  >
    {DOORS[door]}
  </svg>
);
