import {
  type SweaterColors,
  sweaterKit,
} from "../../../../packages/ui/src/ice";
import { cuts } from "../../../../packages/ui/src/numerals";

import { clubBands, falcon, type Pattern } from "./club";
import type { Finish } from "./looks";
import { emblem, trim } from "./marks";

/** The film supplies colors and, sometimes, a number. Only a rehearsal can have a nameplate. */
export type Uniform = SweaterColors & {
  number: string | null;
  official?: boolean;
  rehearsal?: {
    name: string;
    crest?: "club" | "number" | "plain" | "falcon" | "shield";
    pattern?: Pattern;
    letter?: "C" | "A";
    shell?: string;
    gloves?: string;
    pants?: string;
  };
};

export const clubColours = (kit: Uniform, style: Finish) => {
  const { body, number, stripe } = sweaterKit(kit);
  const club = style === "signature" || style === "playbook";
  const dark = "#101e35";
  return {
    team: kit.rehearsal?.gloves ?? (club ? dark : body),
    shell: kit.rehearsal?.shell ?? (club ? dark : body),
    trim: club ? body : stripe,
    stripe: number,
    pants: kit.rehearsal?.pants ?? dark,
  };
};

const width = (digit: string) => (digit === "1" ? 80 : 90);

function numbers(
  c: CanvasRenderingContext2D,
  kit: Uniform,
  x: number,
  y: number,
  height: number,
  max: number,
) {
  const { number } = kit;
  if (!number || !/^\d{1,3}$/.test(number)) return;
  const { number: thread, rim, stripe } = sweaterKit(kit);
  const digits = Array.from(number);
  const total = digits.reduce((size, d) => size + width(d) + 20, -20);
  c.save();
  c.translate(x, y);
  c.scale(Math.min(max / total, height / 146), height / 146);
  c.translate(-total / 2, 0);
  c.lineJoin = "round";
  for (const d of digits) {
    const path = new Path2D(cuts[Number(d)]);
    c.lineWidth = 13;
    c.strokeStyle = stripe;
    c.stroke(path);
    c.lineWidth = 7;
    c.strokeStyle = rim;
    c.stroke(path);
    c.fillStyle = thread;
    c.fill(path, "evenodd");
    c.setLineDash([1.4, 1.1]);
    c.lineWidth = 0.9;
    c.strokeStyle = "rgba(12,24,38,.38)";
    c.stroke(path);
    c.setLineDash([]);
    c.translate(width(d) + 20, 0);
  }
  c.restore();
}

// A sewn crest with the three blades of the Hone mark.
function crest(c: CanvasRenderingContext2D, kit: Uniform) {
  const { stripe, number, rim } = sweaterKit(kit);
  c.save();
  c.translate(512, 447);
  c.scale(0.87, 1);
  const shield = new Path2D(
    "M-222 -165 Q0 -246 222 -165 L201 24 Q182 136 0 221 Q-182 136 -201 24 Z",
  );
  c.fillStyle = rim;
  c.lineJoin = "round";
  c.strokeStyle = number;
  c.lineWidth = 19;
  c.stroke(shield);
  c.fill(shield);
  c.strokeStyle = stripe;
  c.lineWidth = 7;
  c.stroke(shield);
  c.setLineDash([3, 3]);
  c.strokeStyle = number;
  c.lineWidth = 2;
  c.stroke(shield);
  c.setLineDash([]);
  for (let n = 0; n < 3; n++) {
    c.save();
    c.translate(35 - n * 37, -130 + n * 84);
    c.fillStyle = n === 2 ? stripe : number;
    c.fill(new Path2D("M-119 54 L-62 -3 H123 L66 54Z"));
    c.restore();
  }
  c.restore();
}

/** A single atlas, including matching sleeves and socks. No image requests or markup. */
export function uniformCanvas(
  kit: Uniform,
  size = 1024,
  style: Finish = "match",
) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const c = canvas.getContext("2d", { alpha: false });
  if (!c) throw new Error("Couldn't draw the jersey");
  c.scale(size / 2048, size / 2048);
  const { body, number, yoke, stripe, line } = sweaterKit(kit);
  function fill(x: number, y: number, w: number, h: number, color: string) {
    if (!c) return;
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }
  function seam(x: number, y: number, w: number, h: number) {
    if (!c) return;
    c.save();
    c.strokeStyle = "rgba(255,255,255,.24)";
    c.lineWidth = 2.5;
    c.setLineDash([4, 3]);
    c.strokeRect(x, y, w, h);
    c.restore();
  }
  const band = (x: number, y: number, w: number, h: number) => {
    fill(x, y, w, h, line);
    fill(x, y + h * 0.135, w, h * 0.73, body);
    fill(x, y + h * 0.217, w, h * 0.566, stripe);
    seam(x, y + 4, w, h - 8);
  };
  fill(0, 0, 2048, 2048, body);
  // Pants and the side seam follow the outside of each thigh.
  fill(1552, 1024, 496, 1024, "#162032");
  fill(1777, 1024, 46, 1024, "#0b1423");
  fill(1788, 1024, 24, 1024, kit.official ? "#101722" : stripe);
  fill(1796, 1024, 8, 1024, kit.official ? "#101722" : line);
  seam(1771, 1024, 58, 1024);
  seam(1552, 1988, 496, 20);
  if (kit.official) {
    fill(0, 0, 2048, 1024, "#151c26");
    fill(0, 1024, 1552, 1024, "#151c26");
    for (let x = 16; x < 2032; x += 112) fill(x, 98, 55, 850, "#fafbfc");
    for (let x = 16; x < 1024; x += 110) fill(x, 1100, 55, 853, "#fafbfc");
    fill(0, 1285, 1024, 135, "#fb6524");
    return canvas;
  }
  // Raglan yoke, the double row of stitching, the hem and the reinforced cuff.
  c.fillStyle = yoke;
  const shoulder = new Path2D(
    "M0 0H2048V224Q1810 105 1536 109Q1288 105 1024 224Q776 112 512 133Q248 112 0 224Z",
  );
  c.fill(shoulder);
  c.strokeStyle = stripe;
  c.lineWidth = 16;
  c.stroke(shoulder);
  c.setLineDash([5, 4]);
  c.lineWidth = 2.4;
  c.strokeStyle = number;
  c.stroke(shoulder);
  c.setLineDash([]);
  band(0, 770, 2048, 163);
  seam(0, 979, 2048, 10);
  seam(40, 184, 194, 800);
  seam(790, 184, 192, 800);
  seam(1066, 184, 142, 800);
  seam(1864, 184, 144, 800);
  fill(0, 1024, 1024, 135, yoke);
  fill(0, 1159, 1024, 16, stripe);
  band(0, 1495, 1024, 193);
  fill(0, 1880, 1024, 168, yoke);
  fill(0, 1880, 1024, 18, stripe);
  seam(4, 1173, 1016, 800);
  band(1024, 1392, 528, 212);
  for (const y of [1292, 1776]) {
    fill(1024, y, 528, 32, "rgba(255,255,255,.23)");
    fill(1024, y, 528, 4, "rgba(255,255,255,.15)");
    fill(1024, y + 30, 528, 3, "rgba(0,0,0,.15)");
  }
  const colors = sweaterKit(kit);
  const diagram = style === "playbook";
  const pattern =
    kit.rehearsal?.pattern ??
    (diagram ? "classic" : style === "signature" ? "wing" : undefined);
  if (pattern)
    clubBands(c, style, colors, pattern, clubColours(kit, style).pants);
  else if (style !== "match") trim(c, style, colors);
  if (!pattern && kit.rehearsal?.pants) {
    fill(1552, 1024, 496, 1024, kit.rehearsal.pants);
    fill(1788, 1024, 24, 1024, stripe);
    seam(1771, 1024, 58, 1024);
  }
  const badge =
    kit.rehearsal?.crest ??
    (diagram || style === "facets" || style === "cutaway" ? "number" : "club");
  if (badge === "number")
    numbers(c, kit, 512, 244, diagram ? 434 : 369, diagram ? 546 : 469);
  else if (badge !== "plain") {
    if (badge === "shield") crest(c, kit);
    else if (badge === "falcon" || style === "signature") falcon(c, colors);
    else if (style === "match" || diagram) crest(c, kit);
    else emblem(c, style, colors);
  }
  if (kit.rehearsal?.letter) {
    c.save();
    c.font = "900 83px Arial, sans-serif";
    c.fillStyle = number;
    c.strokeStyle = colors.rim;
    c.lineWidth = 7;
    c.textAlign = "center";
    c.strokeText(kit.rehearsal.letter, 723, 292, 70);
    c.fillText(kit.rehearsal.letter, 723, 292, 70);
    c.restore();
  }
  numbers(c, kit, 512, 1220, diagram ? 232 : 201, diagram ? 332 : 308);
  const plate = Array.from(kit.rehearsal?.name.trim().toUpperCase() ?? "")
    .slice(0, 14)
    .join("");
  if (plate) {
    const pad = Math.min(554, Math.max(180, plate.length * 49 + 40));
    fill(1536 - pad / 2, 153, pad, 101, body);
    seam(1536 - pad / 2 + 2, 155, pad - 4, 97);
    c.fillStyle = number;
    c.font = "900 83px Arial, sans-serif";
    c.textAlign = "center";
    c.letterSpacing = "4px";
    c.fillText(plate, 1536, 234, pad - 25);
  }
  numbers(c, kit, 1536, plate ? 295 : 211, plate ? 397 : 460, 540);
  return canvas;
}
