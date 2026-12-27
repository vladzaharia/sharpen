import type { SweaterKit } from "../../../../packages/ui/src/ice";
import type { Finish } from "./looks";

type Brush = CanvasRenderingContext2D;

export function emblem(
  c: Brush,
  look: Finish,
  { number, stripe, rim, body }: SweaterKit,
) {
  c.save();
  c.translate(512, 447);
  c.lineJoin = "round";
  if (look === "pro") {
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
  } else if (look === "vintage") {
    c.fillStyle = rim;
    c.strokeStyle = "#f4e2bd";
    c.lineWidth = 13;
    c.beginPath();
    c.arc(0, 0, 173, 0, Math.PI * 2);
    c.fill();
    c.stroke();
    c.lineWidth = 8;
    c.strokeStyle = stripe;
    c.beginPath();
    c.arc(0, 0, 151, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = "#f4e2bd";
    c.fill(
      new Path2D(
        "M-104 -107H-18V-82H-35V-21H35V-82H18V-107H104V-82H88V82H104V107H18V82H35V18H-35V82H-18V107H-104V82H-88V-82H-104Z",
      ),
    );
  } else if (look === "toon") {
    c.rotate(-0.18);
    c.scale(0.89, 1);
    c.fillStyle = stripe;
    c.strokeStyle = rim;
    c.lineWidth = 31;
    const star = new Path2D(
      "M0 -223L64 -104L191 -153L158 -29L255 37L122 88L151 199L0 149L-155 208L-118 79L-251 37L-157 -47L-199 -154L-57 -107Z",
    );
    c.stroke(star);
    c.fill(star);
    c.strokeStyle = number;
    c.lineWidth = 10;
    c.stroke(star);
    c.fillStyle = rim;
    c.beginPath();
    c.roundRect(-123, -47, 246, 135, [48]);
    c.fill();
    c.fillStyle = number;
    c.beginPath();
    c.ellipse(0, -40, 123, 65, 0, 0, Math.PI * 2);
    c.stroke();
    c.fill();
    c.fillStyle = body;
    c.fill(
      new Path2D("M-65 -39L-38 -67H67L41 -39ZM-67 -10L-50 -28H28L11 -10Z"),
    );
  } else {
    c.transform(1, 0, -0.17, 1, 0, 0);
    for (const flip of [-1, 1]) {
      c.save();
      c.scale(flip, 1);
      c.fillStyle = rim;
      const wing = new Path2D(
        "M0 -116 L242 -203 L200 -105 L245 -153 L192 -39 L105 79 L0 174Z",
      );
      c.strokeStyle = number;
      c.lineWidth = 24;
      c.stroke(wing);
      c.fill(wing);
      c.fillStyle = stripe;
      c.fill(new Path2D("M22 -85 L198 -154 L149 -60 L22 2Z"));
      c.fillStyle = number;
      c.fill(new Path2D("M22 21 L157 -38 L114 25 L22 71Z"));
      c.fill(new Path2D("M22 89 L84 59 L22 130Z"));
      c.restore();
    }
  }
  c.restore();
}

export function trim(c: Brush, finish: Finish, kit: SweaterKit) {
  const { stripe, body, line, rim, number } = kit;
  const bars = (x: number, y: number, w: number, h: number) => {
    c.fillStyle = body;
    c.fillRect(x, y - 20, w, h + 40);
    if (finish === "pro") {
      c.fillStyle = number;
      c.fillRect(x, y, w, h * 0.082);
      c.fillRect(x, y + h * 0.89, w, h * 0.11);
      c.fillStyle = stripe;
      c.fillRect(x, y + h * 0.145, w, h * 0.64);
      c.save();
      c.beginPath();
      c.rect(x, y + h * 0.145, w, h * 0.64);
      c.clip();
      // Woven herringbone weave inside the contrasting stripe.
      for (let d = -h; d < w; d += 32) {
        c.fillStyle = "rgba(0,0,0,.115)";
        c.fill(
          new Path2D(
            `M${x + d} ${y + h}l${h * 0.82} ${-h}h13l${-h * 0.82} ${h}Z`,
          ),
        );
      }
      c.strokeStyle = "rgba(255,255,255,.42)";
      c.lineWidth = 2;
      c.setLineDash([3, 3]);
      c.strokeRect(x, y + h * 0.175, w, h * 0.58);
      c.restore();
    } else if (finish === "vintage") {
      c.fillStyle = stripe;
      c.fillRect(x, y, w, h);
      c.fillStyle = "#f4e2bd";
      for (const f of [0.12, 0.63]) c.fillRect(x, y + h * f, w, h * 0.25);
      c.fillStyle = rim;
      c.fillRect(x, y + h * 0.463, w, h * 0.077);
    } else if (finish === "toon" || finish === "facets") {
      c.fillStyle = number;
      c.fillRect(x, y, w, h);
      const shape = new Path2D();
      shape.moveTo(x, y + h * 0.17);
      for (let i = 0; i < 4; i++)
        shape.lineTo(x + (w * (i + 1)) / 4, y + h * (i % 2 ? 0.17 : 0.47));
      shape.lineTo(x + w, y + h);
      for (let i = 3; i >= 0; i--)
        shape.lineTo(x + (w * i) / 4, y + h * (i % 2 ? 1 : 0.82));
      c.fillStyle = stripe;
      c.fill(shape);
    } else if (finish === "ink") {
      c.fillStyle = line;
      c.fillRect(x, y, w, h);
      c.fillStyle = rim;
      c.fillRect(x, y + h * 0.09, w, h * 0.81);
      c.save();
      c.beginPath();
      c.rect(x, y, w, h);
      c.clip();
      for (let i = -h; i < w + h; i += 48) {
        c.fillStyle = stripe;
        c.fill(
          new Path2D(
            `M${x + i} ${y + h}l${h * 0.8} ${-h}h28l${-h * 0.8} ${h}Z`,
          ),
        );
      }
      c.restore();
    } else if (finish === "cutaway") {
      c.fillStyle = number;
      c.fillRect(x, y, w, h);
      c.fillStyle = stripe;
      c.fillRect(x, y + h * 0.075, w, h * 0.85);
      c.fillStyle = body;
      c.fillRect(x, y + h * 0.14, w, h * 0.72);
    }
  };
  if (finish === "vintage") {
    c.fillStyle = body;
    c.fillRect(0, 0, 2048, 250);
    c.fillRect(0, 1024, 1024, 183);
    c.fillStyle = stripe;
    c.fillRect(0, 1024, 1024, 58);
    c.fillStyle = "#f4e2bd";
    c.fillRect(0, 1082, 1024, 16);
    c.fillStyle = "#41271f";
    c.fillRect(1552, 1024, 496, 1024);
    c.fillStyle = "#8c5230";
    c.fillRect(1764, 1024, 68, 1024);
    c.fillStyle = "#e6c7a0";
    c.fillRect(1771, 1024, 6, 1024);
    c.fillRect(1819, 1024, 6, 1024);
  }
  if (finish === "pro") {
    // Vented, reinforced side panels, shoulders and contrasting gussets.
    for (const [x, w] of [
      [0, 177],
      [847, 354],
      [1871, 177],
    ] as const) {
      c.fillStyle = "rgba(0,0,0,.21)";
      c.fillRect(x, 238, w, 529);
      c.fillStyle = "rgba(0,0,0,.41)";
      c.beginPath();
      for (let j = 268; j < 766; j += 11)
        for (let i = x + 10; i < x + w - 9; i += 8) {
          const k = i + 4 * (j % 2);
          c.moveTo(k, j);
          c.ellipse(k, j, 1.9, 3.3, 0, 0, Math.PI * 2);
        }
      c.fill();
    }
    c.fillStyle = rim;
    c.fillRect(1764, 1024, 72, 1024);
    c.fillStyle = stripe;
    c.fillRect(1770, 1024, 16, 1024);
    c.fillRect(1814, 1024, 16, 1024);
    c.fillStyle = number;
    c.fillRect(1794, 1024, 12, 1024);
    c.fillStyle = stripe;
    c.fillRect(0, 1860, 1024, 8);
    c.fillStyle = number;
    c.fillRect(0, 1884, 1024, 11);
  }
  if (finish === "cutaway") {
    c.save();
    c.strokeStyle = number;
    c.lineWidth = 2;
    c.beginPath();
    for (let x = 0; x <= 2048; x += 64) {
      c.moveTo(x, 0);
      c.lineTo(x, 2048);
      c.moveTo(0, x);
      c.lineTo(2048, x);
    }
    c.stroke();
    c.restore();
  }
  bars(0, 767, 2048, 168);
  bars(0, 1495, 1024, 193);
  bars(1024, 1392, 528, 212);
  if (finish === "ink") {
    c.save();
    c.fillStyle = rim;
    for (let y = 0; y < 2048; y += 13) {
      for (let x = (y % 26) / 2; x < 2048; x += 13) {
        const d = Math.abs(Math.cos((x * Math.PI) / 512));
        c.beginPath();
        c.arc(x, y, d ** 4 * 4.75 + 0.5, 0, Math.PI * 2);
        c.fill();
      }
    }
    c.restore();
  }
}
