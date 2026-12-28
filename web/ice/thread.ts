import { CanvasTexture } from "three";
import { cuts } from "../../packages/ui/src/numerals";

// Two small masks cover every kit in a game. Each channel is a thread,
// combined in the fragment shader with the colours of the current skater.
const body = "#f00",
  stripe = "#0f0",
  number = "#00f",
  rim = "#000";
type Brush = CanvasRenderingContext2D;

function mask(w: number, h: number, paint: (c: Brush) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext("2d", { alpha: false });
  if (!c) throw new Error("Cannot paint sweater");
  paint(c);
  const tex = new CanvasTexture(canvas);
  tex.flipY = false;
  return tex;
}

function crest(c: Brush) {
  c.save();
  c.translate(512, 447);
  c.lineJoin = "round";
  // North star over twin peaks. Each layer is a separate patch of twill.
  c.translate(0, 6);
  c.scale(0.87, 0.96);
  const patch = (path: string, ink: string, edge: string, weight: number) => {
    const badge = new Path2D(path);
    c.fillStyle = ink;
    c.strokeStyle = edge;
    c.lineWidth = weight;
    if (weight) c.stroke(badge);
    c.fill(badge);
    c.strokeStyle = "rgba(0,0,0,.23)";
    c.lineWidth = 1.6;
    c.setLineDash([2.5, 2]);
    c.stroke(badge);
    c.setLineDash([]);
  };
  patch(
    "M0 -202 Q78 -202 154 -126 L216 -156 194 -68 Q226 -22 224 35 L185 47 Q148 161 0 210 Q-148 161 -185 47 L-224 35 Q-226 -22 -194 -68 L-216 -156 -154 -126 Q-85 -202 0 -202Z",
    rim,
    number,
    24,
  );
  patch(
    "M-192 -38 Q-134 -163 0 -182 Q138 -161 192 -38 L170 -57 Q103 -136 0 -151 Q-113 -136 -192 -38Z",
    stripe,
    rim,
    4,
  );
  patch(
    "M-233 34 L-88 -93 L-50 -51 L13 -119 L136 17 L91 7 L14 -56 L-52 13 L-88 -28 L-166 21Z",
    number,
    rim,
    14,
  );
  patch(
    "M-204 62 L-83 -6 L-50 38 L14 -36 L13 31 L58 49 L159 -64 L225 7 L166 -11 L63 95 L-12 69 L-78 108 L-72 59Z",
    stripe,
    rim,
    6,
  );
  patch("M-104 122 L-10 88 L60 114 L103 85 Q83 136 0 177Z", number, rim, 5);
  patch(
    "M0 -232 L14 -183 L68 -165 L14 -150 L0 -106 L-15 -151 L-68 -165 L-14 -183Z",
    number,
    rim,
    9,
  );

  c.restore();
}

export function panel(book: boolean) {
  return mask(448, 448, (c) => {
    c.scale(448 / 2048, 448 / 2048);
    function fill(ink: string, x: number, y: number, w: number, h: number) {
      c.fillStyle = ink;
      c.fillRect(x, y, w, h);
    }
    fill(body, 0, 0, 2048, 2048);
    fill(rim, 1552, 1024, 496, 1024);
    if (book) {
      for (const [x, y, w, h] of [
        [0, 765, 2048, 168],
        [0, 1506, 1024, 187],
        [1024, 1398, 528, 192],
      ] as const) {
        fill(number, x, y, w, h);
        fill(stripe, x, y + h * 0.175, w, h * 0.65);
      }
      return;
    }
    const shoulder = new Path2D(
      "M0 0H2048V224Q1810 105 1536 109Q1288 105 1024 224Q776 112 512 133Q248 112 0 224Z",
    );
    c.fillStyle = "#680000";
    c.fill(shoulder);
    c.strokeStyle = stripe;
    c.lineWidth = 16;
    c.stroke(shoulder);
    for (const [x, w] of [
      [0, 177],
      [847, 354],
      [1871, 177],
    ] as const)
      fill("#b00000", x, 238, w, 529);
    fill("#680000", 0, 1024, 1024, 135);
    fill(stripe, 0, 1159, 1024, 16);
    fill("#680000", 0, 1880, 1024, 168);
    fill(stripe, 0, 1860, 1024, 8);
    fill(number, 0, 1884, 1024, 11);
    fill(stripe, 1770, 1024, 16, 1024);
    fill(stripe, 1814, 1024, 16, 1024);
    fill(number, 1794, 1024, 12, 1024);
    for (const [x, y, w, h] of [
      [0, 767, 2048, 168],
      [0, 1495, 1024, 193],
      [1024, 1392, 528, 212],
    ] as const) {
      fill(number, x, y, w, h * 0.082);
      fill(number, x, y + h * 0.89, w, h * 0.11);
      fill(stripe, x, y + h * 0.145, w, h * 0.64);
      c.save();
      c.beginPath();
      c.rect(x, y + h * 0.145, w, h * 0.64);
      c.clip();
      c.fillStyle = "rgba(0,0,0,.12)";
      for (let d = -h; d < w; d += 32)
        c.fill(
          new Path2D(
            `M${x + d} ${y + h}l${h * 0.82} ${-h}h13l${-h * 0.82} ${h}Z`,
          ),
        );
      c.restore();
    }
    crest(c);
  });
}

// Ten glyphs in two rows, with a contrasting keyline on both sides of
// the outline. These are the same cuts as the sweaters in From above.
export function numerals() {
  return mask(420, 252, (c) => {
    c.scale(0.7, 0.7);
    c.lineJoin = "round";
    for (const [i, digit] of cuts.entries()) {
      c.save();
      c.translate(
        (i % 5) * 120 + (i === 1 ? 20 : 15),
        Math.floor(i / 5) * 180 + 17,
      );
      const glyph = new Path2D(digit);
      c.lineWidth = 13;
      c.strokeStyle = stripe;
      c.stroke(glyph);
      c.lineWidth = 7;
      c.strokeStyle = body;
      c.stroke(glyph);
      c.fillStyle = number;
      c.fill(glyph, "evenodd");
      c.restore();
    }
  });
}
