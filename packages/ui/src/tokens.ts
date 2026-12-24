/** How strongly the system speaks. A volume inside another may only be quieter. */
export type Volume = "loud" | "working" | "calm";

/** Degrees. Every edge and every leaning line comes from this number. */
export const SLOPE = 5;

/** The surfaces a volume stands on when the theme brings none. */
export type Neutrals = {
  ground: string;
  surface: string;
  raised: string;
  steel: string;
  rule: string;
  /** A closed block that waits for its turn. */
  waiting: string;
};
/** Pixels. What a wider window or a finer pointer may change. */
export type Sizes = {
  control: number;
  thumb: number;
  band: number;
  body: number;
};
export type VolumeTokens = Sizes & {
  /** Degrees an edge climbs. */
  cut: number;
  /** Degrees a line that stands alone climbs. */
  line: number;
  /** Degrees slats, thumbs and tabs lean. */
  slant: number;
  /** 0 squares every small tab. */
  lip: 0 | 1;
  gap: number;
  radius: number;
  lead: number;
  small: number;
  neutrals: Neutrals;
  side?: Partial<Sizes>;
  /** From the third pane up, with a mouse. */
  precise?: Partial<Sizes>;
};

/** Pixels at the browser's own text size, written as rem. */
export const type = { title: 28, lead: 20, body: 16, small: 13 } as const;

const night: Neutrals = {
  ground: "#000000",
  surface: "#121517",
  raised: "#1f2427",
  steel: "#2d3438",
  rule: "#2a3034",
  waiting: "#171d20",
};
const loud: VolumeTokens = {
  cut: SLOPE,
  line: SLOPE,
  slant: 9,
  lip: 1,
  gap: 5,
  radius: 8,
  control: 48,
  thumb: 60,
  band: 47,
  lead: type.lead,
  body: type.body,
  small: type.small,
  neutrals: night,
  side: { thumb: 64, band: 58 },
};
export const volumes: Record<Volume, VolumeTokens> = {
  loud,
  working: {
    ...loud,
    line: 0,
    control: 56,
    thumb: 72,
    small: 14,
    side: { band: 58 },
  },
  calm: {
    cut: 0,
    line: 0,
    slant: 0,
    lip: 0,
    gap: 0,
    radius: 6,
    control: 44,
    thumb: 48,
    band: 52,
    lead: 18,
    body: type.body,
    small: type.small,
    neutrals: {
      ground: "#0e1113",
      surface: "#161b1e",
      raised: "#23292d",
      steel: "#333c42",
      rule: "#2a3136",
      waiting: "#0e1113",
    },
    side: { body: 15 },
    precise: { control: 40, thumb: 44 },
  },
};

/** Pixels of window width: the side list appears, then the third pane. */
export const breakpoints = { side: 768, three: 1100 } as const;
/** In em, so that larger text falls back to the narrower form. */
export const media = {
  side: `(min-width: ${breakpoints.side / type.body}em)`,
  three: `(min-width: ${breakpoints.three / type.body}em)`,
} as const;

/** Pixels, the same in every volume. */
export const frame = {
  base: { pad: 16, head: 56, nav: 60 },
  side: { pad: 24, head: 64, nav: 0 },
  three: { pad: 28 },
  /** Between the third pane's cut and what stands left of it. */
  clear: 20,
} as const;

/** Foregrounds and tones a theme may replace. */
export const colors = {
  snow: "#f3f7f8",
  frost: "#e6edef",
  muted: "#abb5bc",
  "line-strong": "#7c8a93",
  success: "#76dfad",
  /** A pressed "In". More saturated than a completed state, to hold beside a paint. */
  go: "#3ddc52",
  warning: "#ffbd60",
  danger: "#ff857b",
  "tone-success": "#173329",
  "tone-warning": "#3b3022",
  "tone-error": "#402422",
} as const;
export const scrim = "#000000b8";
/** The red line on painted ice. It is neither a tone nor a team's color, so no theme reaches it. */
export const iceRed = "#e2384a";
/** The land of rink-media/seattle.svg. */
export const mapLand = "#1b2023";
/** The same on every ground: no theme reaches them. */
export const fixed = {
  black: "#000000",
  white: "#ffffff",
  tile: "#20272b",
  /** What a blade leaves behind: the line of a wait. */
  lime: "#c9fa3d",
};
/** What a picture of the rink is painted with: the sheet, its marks, a call and the roads of a play. */
export const rink = {
  ice: "#f4f9fb",
  floor: "#eaf2f6",
  blue: "#1c50a8",
  crease: "#a7d8f2",
  boards: "#5d6a72",
  kick: "#f2c230",
  glass: "#c3d8e4",
  post: "#8fa7b5",
  zone: "#7fd6f7",
  call: "#ff5a3c",
  fair: "#1ba676",
  "fair-tag": "#0b5c3f",
  us: "#12355f",
  them: "#d6551f",
  rubber: "#262c32",
  grip: "#3d454d",
} as const;
export const fonts = {
  heading: "Archivo, system-ui, sans-serif",
  body: "Inter, system-ui, sans-serif",
} as const;
/** Only under what lies above the page. */
export const shadows = {
  overlay: "0 6px 24px #0005",
  sheet: "0 18px 60px #0007",
} as const;

export type NamedPaint =
  "accent" | "snow" | "steel" | "black" | "trouble" | "warning" | "danger";
export const paints: Record<NamedPaint, { paint: string; ink: string }> = {
  accent: { paint: "#c9fa3d", ink: "#000000" },
  snow: { paint: colors.snow, ink: "#000000" },
  steel: { paint: night.steel, ink: colors.snow },
  black: { paint: "#000000", ink: colors.snow },
  trouble: { paint: colors.danger, ink: "#000000" },
  warning: { paint: colors.warning, ink: "#000000" },
  danger: { paint: colors.danger, ink: "#000000" },
};
/** The dark fields on which a paint is only a lit edge. */
export const dark = { trouble: "#000000", quiet: "#101416" } as const;

/** Physical numbers: kg, N/m and Ns/m, moving from 0 to 1. The overshoot is a
 * share of the way, so whoever moves far with `hop` has to shorten its way. */
export const springs = {
  settle: { mass: 1, stiffness: 288, damping: 27.9 },
  hop: { mass: 1, stiffness: 345, damping: 22.1 },
  digit: { mass: 1, stiffness: 360, damping: 31.2 },
  pop: { mass: 1, stiffness: 337, damping: 22.1 },
} as const satisfies Record<
  string,
  { mass: number; stiffness: number; damping: number }
>;
export type SpringName = keyof typeof springs;

type Curve = readonly [x1: number, y1: number, x2: number, y2: number];
export const eases = {
  ease: [0.2, 0.8, 0.2, 1],
  "ease-exit": [0.4, 0, 1, 1],
} as const satisfies Record<string, Curve>;
/** For a browser without linear(). */
export const springFallbacks: Record<SpringName, Curve> = {
  settle: [0.22, 1.1, 0.36, 1],
  hop: [0.34, 1.45, 0.64, 1],
  digit: [0.22, 1.1, 0.36, 1],
  pop: [0.34, 1.45, 0.64, 1],
};

/** Milliseconds. */
export const durations = {
  leave: 340,
  enter: 480,
  open: 460,
  reorder: 380,
  layerIn: 340,
  layerOut: 180,
  everythingIn: 320,
  everythingOut: 180,
  digits: 340,
  fade: 120,
} as const;
