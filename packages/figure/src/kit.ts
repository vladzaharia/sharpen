// What somebody wears: a few colors, a pattern, a number and a name, painted at
// run time. One color from the film is enough for a whole kit.
import { letter } from "./letters";
import type layout from "./sweater-uv.json";

/** The colors a face of the mesh can take, in the order of model/tools.py. */
export const ZONES = [
  ...["own", "helmet", "helmetTrim", "cage", "glove", "gloveTrim", "pants"],
  ...["pantsTrim", "sock", "sockTrim", "skate", "skateTrim", "shaft"],
  ...["shaftTrim", "tape", "grip", "pad", "padTrim", "black", "white", "steel"],
  ...["strap", "jersey", "jerseyTrim", "skin", "holder"],
] as const;
export type Zone = (typeof ZONES)[number];

export type Pattern = "plain" | "stripes" | "yoke" | "bands" | "blade";
export type Kit = {
  main: string;
  second: string;
  third: string;
  pattern: Pattern;
  /** Number and name, and the line around them. */
  ink: string;
  edge?: string;
  /** The tone of the skin; its picture holds only what is on it. */
  skin?: string;
  /** Anything of the gear that is not as usual. */
  gear?: Partial<Record<Zone, string>>;
};

export type Worn = { kit: Kit; number?: number | null; name?: string; letter?: "C" | "A"; /** On the chest: a team's logo, or its letters while it has none. */ crest?: CanvasImageSource | string };

const channels = (hex: string) =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
export const linear = (hex: string) =>
  channels(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
/** How light a color is, 0 to 1. */
export const light = (hex: string) => {
  const [r, g, b] = linear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const mixed = (a: string, b: string, t: number) =>
  `#${channels(a)
    .map((v, i) => Math.round(255 * (v + ((channels(b)[i] as number) - v) * t)).toString(16).padStart(2, "0"))
    .join("")}`;

/** A whole kit from the one color the film knows of a side. */
export function kitFrom(color: string, pattern: Pattern = "plain"): Kit {
  const pale = light(color) > 0.3;
  const second = pale ? "#14171b" : "#f4f6f7";
  return {
    main: color,
    second,
    third: pale ? "#f4f6f7" : mixed(color, "#000000", 0.55),
    pattern,
    ink: second,
    edge: pale ? undefined : mixed(color, "#000000", 0.6),
  };
}

/** The color of every zone of the mesh. A goalie's mask is white with the team's color on it. */
export function palette(kit: Kit, goalie = false): Record<Zone, string> {
  const dark = "#15171a";
  const pale = light(kit.main) > 0.75;
  return {
    ...{ own: "#ffffff", helmet: goalie || pale ? "#f2f4f5" : dark, helmetTrim: goalie && !pale ? kit.main : "#0c0d0e" },
    ...{ cage: "#c4cacf", glove: "#181a1d", gloveTrim: "#eef1f2" },
    ...{ pants: "#14161a", pantsTrim: kit.pattern === "plain" ? "#14161a" : kit.second },
    ...{ sock: kit.main, sockTrim: kit.pattern === "plain" ? kit.main : kit.second },
    ...{ skate: "#15161a", skateTrim: "#dfe3e6", shaft: "#1a1c1f", shaftTrim: "#8f979d" },
    ...{ tape: "#101113", grip: "#f1f1ec", pad: "#f4f5f5", padTrim: kit.main },
    ...{ black: "#0d0e10", white: "#f1f3f3", steel: "#dbe0e4", strap: "#1b1c1f" },
    ...{ jersey: kit.main, jerseyTrim: kit.second, skin: kit.skin ?? "#c9977a", holder: "#f2f4f4" },
    ...kit.gear,
  };
}

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Island = {
  rect: [number, number, number, number];
  /** Of a square of 1024. */
  texels_per_meter: number;
  [line: string]: unknown;
};
/** Paints the sweater on a square. The same function serves near and far figures. */
export function paint(ctx: Context, size: number, { kit, number, name, letter: rank, crest }: Worn, on: typeof layout, flipped = false) {
  const islands = on.islands as unknown as Record<"back" | "front" | "rightSleeve" | "leftSleeve", Island>;
  // On a mirrored figure the print is mirrored too, so that it reads right.
  const print = (text: string, x: number, y: number, style: Parameters<typeof letter>[4]) => {
    ctx.save();
    ctx.translate(x, y);
    if (flipped) ctx.scale(-1, 1);
    letter(ctx, text, 0, 0, style);
    ctx.restore();
  };
  const px = (v: number) => v * size;
  const down = (v: number) => (1 - v) * size;
  ctx.save();
  ctx.fillStyle = kit.main;
  ctx.fillRect(0, 0, size, size);
  for (const [which, island] of Object.entries(islands)) {
    const [u0, v0, u1, v1] = island.rect;
    const scale = (island.texels_per_meter / 1024) * size;
    ctx.save();
    ctx.beginPath();
    ctx.rect(px(u0), down(v1), px(u1 - u0), px(v1 - v0));
    ctx.clip();
    const band = (from: number, high: number, color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(px(u0), from - high * scale, px(u1 - u0), high * scale);
    };
    const at = (key: string) => down(island[key] as number);
    const sleeve = which.endsWith("Sleeve");
    const edge = at(sleeve ? "cuff" : "hem");
    if (kit.pattern === "stripes" || kit.pattern === "yoke") {
      const start = edge - 0.05 * scale;
      band(start, 0.03, kit.second);
      band(start - 0.045 * scale, 0.05, kit.third);
      band(start - 0.11 * scale, 0.03, kit.second);
    } else if (kit.pattern === "bands") {
      band(edge, 0.11, kit.second);
      if (sleeve) band(at("elbow") - 0.02 * scale, 0.1, kit.second);
    } else if (kit.pattern === "blade") {
      ctx.fillStyle = kit.second;
      ctx.beginPath();
      const [x0, x1] = [px(u0), px(u1)];
      const rise = (sleeve ? 0.05 : 0.09) * scale;
      ctx.moveTo(x0, edge);
      ctx.lineTo(x1, edge);
      ctx.lineTo(x1, edge - 0.05 * scale - (which === "back" || which === "leftSleeve" ? rise : 0));
      ctx.lineTo(x0, edge - 0.05 * scale - (which === "back" || which === "leftSleeve" ? 0 : rise));
      ctx.fill();
    }
    if (kit.pattern === "yoke") {
      if (sleeve) {
        ctx.fillStyle = kit.second;
        ctx.fillRect(px(u0), down(v1), px(u1 - u0), 0.07 * scale);
      } else {
        const x = px(island.center as number);
        const top = down(v1);
        const low = at("yoke");
        ctx.fillStyle = kit.second;
        ctx.beginPath();
        ctx.moveTo(px(u0), top);
        ctx.lineTo(px(u0), low - 0.05 * scale);
        ctx.quadraticCurveTo(x, low + 0.05 * scale, px(u1), low - 0.05 * scale);
        ctx.lineTo(px(u1), top);
        ctx.fill();
      }
    }
    const ink = { color: kit.ink, edge: kit.edge };
    const has = number !== undefined && number !== null;
    const x = px(island.center as number);
    if (which === "back") {
      const top = at("number");
      const named = name && name.trim() !== "";
      if (named)
        print(name, x, top - 0.092 * scale, {
          ...ink, high: 0.062 * scale, wide: 0.66, bold: 0.2, room: 0.36 * scale, arch: 0.35, edge: undefined,
        });
      if (has) print(String(number), x, top, { ...ink, high: 0.28 * scale, wide: 0.58, room: 0.36 * scale });
    }
    if (sleeve && has)
      print(String(number), x, at("number"), { ...ink, high: 0.1 * scale, wide: 0.58, room: 0.14 * scale });
    if (which === "front" && crest) {
      const middle = at("number") + 0.02 * scale;
      if (typeof crest === "string") {
        ctx.beginPath();
        ctx.arc(x, middle, 0.115 * scale, 0, 7);
        ctx.fillStyle = kit.second;
        ctx.fill();
        ctx.lineWidth = 0.012 * scale;
        ctx.strokeStyle = kit.third === kit.second ? kit.main : kit.third;
        ctx.stroke();
        print(crest, x, middle - 0.065 * scale, { color: kit.main, high: 0.13 * scale, wide: 0.62, room: 0.17 * scale });
      } else {
        const { width, height } = crest as unknown as { width: number; height: number };
        const by = (0.27 * scale) / Math.max(width, height);
        ctx.save();
        ctx.translate(x, middle);
        if (flipped) ctx.scale(-1, 1);
        ctx.drawImage(crest, (-width * by) / 2, (-height * by) / 2, width * by, height * by);
        ctx.restore();
      }
    }
    if (which === "front" && rank)
      print(rank, x + 0.13 * scale, at("number") - 0.17 * scale, { ...ink, high: 0.07 * scale });
    ctx.restore();
  }
  ctx.restore();
}
