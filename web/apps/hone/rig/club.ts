import type { SweaterKit } from "../../../../packages/ui/src/ice";
import type { Finish } from "./looks";

type Brush = CanvasRenderingContext2D;
export type Pattern = "solid" | "classic" | "sash" | "wing";

// Small marks keep their silhouettes at the resolution of an overhead replay.
export function clubBands(
  c: Brush,
  style: Finish,
  colors: SweaterKit,
  pattern: Pattern,
  pants: string,
) {
  const { body, number, stripe } = colors;
  function fill(x: number, y: number, w: number, h: number, color: string) {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }
  function bands(x: number, y: number, w: number, h: number) {
    fill(x, y, w, h, number);
    fill(x, y + 0.175 * h, w, 0.65 * h, stripe);
  }
  fill(0, 0, 2048, 2048, body);
  fill(1552, 1024, 496, 1024, pants);
  const slate = style === "playbook";
  if (pattern === "solid") return;
  if (pattern === "sash") {
    for (const edge of [0, 1024]) {
      c.save();
      c.translate(edge, 0);
      c.beginPath();
      c.rect(0, 0, 1024, 1024);
      c.clip();
      c.transform(
        1,
        edge === 0 ? -0.62 : 0.62,
        0,
        1,
        0,
        edge === 0 ? 748 : 113,
      );
      bands(0, -130, 1024, 252);
      c.restore();
    }
  } else if (pattern === "classic") {
    bands(0, 765, 2048, 168);
    bands(0, 1506, 1024, 187);
    bands(1024, 1398, 528, 192);
    if (slate) return;
  } else {
    // Two shaped shoulder panels end at the raglan seam.
    c.fillStyle = stripe;
    c.fill(
      new Path2D(
        "M0 0H2048V374Q1852 76 1536 98Q1219 76 1024 374Q861 123 512 144Q163 123 0 374Z",
      ),
    );
    fill(0, 1024, 1024, 151, stripe);
    fill(0, 1175, 1024, 18, number);
    fill(0, 803, 2048, 221, stripe);
    fill(0, 796, 2048, 41, number);
    fill(0, 752, 2048, 14, number);
  }
  if (pattern !== "classic") {
    fill(0, 1520, 1024, 158, stripe);
    fill(0, 1520, 1024, 40, number);
    fill(0, 1629, 1024, 40, number);
    fill(0, 1696, 1024, 19, stripe);
    fill(0, 1846, 1024, 178, stripe);
    bands(1024, 1398, 528, 187);
    fill(1024, 1608, 528, 19, number);
  }
  fill(1782, 1024, 36, 1024, body);
  fill(1791, 1024, 18, 1024, number);
  if (!slate) {
    // Double seams without darkening the high-contrast uniform panels.
    c.save();
    c.strokeStyle = "rgba(0,0,0,.27)";
    c.lineWidth = 3;
    c.setLineDash([5, 3]);
    for (const [x, y, w, h] of [
      [0, 958, 2048, 12],
      [0, 1960, 1024, 17],
      [1552, 1976, 496, 10],
      [1775, 1024, 50, 1024],
    ] as const)
      c.strokeRect(x, y, w, h);
    c.restore();
    for (const y of [1290, 1791]) {
      fill(1024, y, 528, 28, "rgba(255,255,255,.19)");
      fill(1024, y, 528, 2, "rgba(255,255,255,.43)");
    }
  }
}

// Original swept falcon in three colours of tackle twill.
export function falcon(c: Brush, colors: SweaterKit) {
  const { number, body, stripe } = colors;
  const base = "#08172a",
    light = "#fffaf0";
  c.save();
  c.translate(509, 454);
  c.scale(0.87, 0.96);
  c.lineJoin = "round";
  const layer = (shape: string, color: string, stroke?: string, w = 0) => {
    const patch = new Path2D(shape);
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = w;
      c.stroke(patch);
    }
    c.fillStyle = color;
    c.fill(patch);
    return patch;
  };
  const cut =
    "M-261 -162Q-164 -147 -74 -165Q47 -193 144 -93L185 -98L176 -68Q260 -44 253 58Q198 11 163 31L93 79L178 69Q38 111 -76 201L-74 129L-181 155L-110 64L-215 81L-154 15L-253 -13L-179 -44Z";
  const border = layer(cut, base, light, 31);
  c.strokeStyle = "rgba(6,12,26,.36)";
  c.lineWidth = 3;
  c.setLineDash([4, 4]);
  c.stroke(border);
  c.setLineDash([]);
  layer(
    "M-205 -138Q-134 -125 -57 -146Q35 -168 130 -83L67 -74Q-9 -96 -120 -94L-76 -69Z",
    light,
  );
  layer("M-117 -111Q9 -134 64 -85Q24 -93 15 -82L-31 -100L-94 -97Z", stripe);
  layer(
    "M-198 -20L-80 -32L-121 -55L-13 -44L72 -7L6 -14L71 10L-41 70L-35 45L-143 100L-42 12Z",
    light,
  );
  layer("M-67 107L123 19L41 85L84 73L-44 157Z", number);
  layer("M55 -33L157 -73L121 -24L94 -16Z", light);
  layer("M105 -40L138 -56L119 -34Z", body);
  layer("M132 -10Q190 -47 214 -6L225 18Q171 -5 85 18Z", "#ffad25");
  layer("M137 2L204 -2Q187 -12 173 -10Z", base);
  c.restore();
}
