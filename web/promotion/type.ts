import glyphs from "./glyphs.json";

/* The brand's letters as outlines. A file looks the same from Safari, Chrome
 * and a print shop, with no font to load and nothing to substitute. */
type Glyph = { o: string; p: number[][]; a: number[] };
type Face = {
  masters: number[];
  glyphs: Record<string, Glyph>;
  kern: Record<string, number[]>;
};
const faces = glyphs as unknown as Record<"display" | "name" | "body", Face>;

/** `display` is Archivo Black from narrow to wide, `name` a calmer Archivo,
 * `body` Inter. Only `display` listens to `width`. */
export type Type = { face?: keyof typeof faces; width?: number };
export const NARROW = 62;
export const WIDE = 125;
/** Capitals and figures stand this high in every face used here. */
export const CAP = 0.69;

const track = { display: -10, name: -12, body: -14 };

function between(masters: number[], width: number) {
  const at = Math.min(Math.max(width, masters[0] ?? 0), masters.at(-1) ?? 0);
  const high = masters.findIndex((master) => master >= at);
  const low = Math.max(0, high - 1);
  const from = masters[low] ?? at;
  const to = masters[high] ?? at;
  const share = to === from ? 0 : (at - from) / (to - from);
  return (values: number[]) =>
    (values[low] ?? 0) * (1 - share) + (values[high] ?? 0) * share;
}

function layout(value: string, { face = "display", width = NARROW }: Type) {
  const { masters, glyphs, kern } = faces[face];
  const chars = Array.from(value.normalize("NFC"));
  if (!chars.every((char) => glyphs[char])) return null;
  const blend = between(masters, width);
  const space = face === "display" ? (width < 75 ? 55 : 45) : 0;
  let x = 0;
  let left = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  const placed = chars.map((char, i) => {
    const glyph = glyphs[char] as Glyph;
    const pair = kern[`${chars[i - 1] ?? ""}${char}`];
    if (i && pair) x += blend(pair);
    const start = x;
    const points = (glyph.p[0] ?? []).map((_, n) =>
      blend(glyph.p.map((master) => master[n] ?? 0)),
    );
    for (let n = 0; n < points.length; n += 2) {
      left = Math.min(left, start + (points[n] ?? 0));
      right = Math.max(right, start + (points[n] ?? 0));
    }
    x += blend(glyph.a) + track[face] + (char === " " ? space : 0);
    return { commands: glyph.o, points, start };
  });
  return right < left ? { placed, left: 0, right: 0 } : { placed, left, right };
}

/** The width of the ink, from the first letter's edge to the last. */
export function measure(value: string, size: number, type: Type = {}) {
  const line = layout(value, type);
  // A name in another script keeps the reader's own font at a width we set.
  if (!line) return Array.from(value).length * size * 0.62;
  return ((line.right - line.left) * size) / 1000;
}

export function fitSize(value: string, room: number, max: number, type?: Type) {
  return Math.min(max, (room / Math.max(measure(value, 100, type), 1)) * 100);
}

/** How wide Archivo must be cut for a line to fill the room at this size. */
export function fitWidth(value: string, room: number, size: number) {
  let low = NARROW;
  let high = WIDE;
  for (let i = 0; i < 14; i++) {
    const width = (low + high) / 2;
    if (measure(value, size, { width }) > room) high = width;
    else low = width;
  }
  return low;
}

export function wrap(value: string, room: number, size: number, type?: Type) {
  const lines: string[] = [];
  for (const word of value.split(" ")) {
    const last = lines.at(-1);
    const next = last ? `${last} ${word}` : word;
    if (last && measure(next, size, type) > room) lines.push(word);
    else lines[Math.max(0, lines.length - 1)] = next;
  }
  return lines;
}

/** The same number of lines, of about the same length. */
export function even(value: string, room: number, size: number, type?: Type) {
  const count = wrap(value, room, size, type).length;
  let width = room;
  while (
    width > room * 0.5 &&
    wrap(value, width - 6, size, type).length === count
  )
    width -= 6;
  return wrap(value, width, size, type);
}

export function xml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

type Placed = Type & {
  align?: "start" | "middle" | "end";
  /** Draw the ink exactly this wide. */
  room?: number;
};

const steps = { M: 1, L: 1, Q: 2, C: 3, Z: 0 };

export function write(
  value: string,
  x: number,
  y: number,
  size: number,
  fill: string,
  { align = "start", room, ...type }: Placed = {},
) {
  const line = layout(value, type);
  const ink = measure(value, size, type);
  const width = room ?? ink;
  const start =
    align === "start" ? x : align === "end" ? x - width : x - width / 2;
  const label = xml(value);
  if (!line)
    return `<text x="${start.toFixed(1)}" y="${y.toFixed(1)}" font-family="Arial,sans-serif" font-weight="700" font-size="${size.toFixed(1)}" textLength="${width.toFixed(1)}" lengthAdjust="spacingAndGlyphs" fill="${fill}">${label}</text>`;
  const scale = size / 1000;
  const across = scale * (ink ? width / ink : 1);
  const digits = size < 90 ? 2 : 1;
  let d = "";
  for (const { commands, points, start: at } of line.placed) {
    let n = 0;
    for (const command of commands) {
      d += command;
      const end = n + 2 * (steps[command as keyof typeof steps] ?? 0);
      const pairs: string[] = [];
      for (; n < end; n += 2) {
        const px = start + (at + (points[n] ?? 0) - line.left) * across;
        const py = y - (points[n + 1] ?? 0) * scale;
        pairs.push(`${+px.toFixed(digits)} ${+py.toFixed(digits)}`);
      }
      d += pairs.join(" ");
    }
  }
  return `<path aria-label="${label}" fill="${fill}" d="${d}"/>`;
}

/** Lines of plain text under each other. */
export function paragraph(
  lines: readonly string[],
  x: number,
  y: number,
  size: number,
  fill: string,
  lead = 1.3,
  type: Placed = {},
) {
  return lines
    .map((line, i) =>
      write(line, x, y + i * size * lead, size, fill, {
        face: "body",
        ...type,
      }),
    )
    .join("");
}
