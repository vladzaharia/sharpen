export type PrintLayout =
  | "letter"
  | "a4"
  | "cards-letter"
  | "cards-a4"
  | "card"
  | "card-bleed";
type Rect = [number, number, number, number];
type Placement = { label: string; url: string; box: Rect };

export function rectangle(value: string | null): Rect {
  const parts = value
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (
    parts?.length !== 4 ||
    !parts.every(Number.isFinite) ||
    !(Number(parts[2]) > 0 && Number(parts[3]) > 0)
  )
    throw new Error("Invalid artwork dimensions");
  return parts as Rect;
}

const numbers = (...args: number[]) =>
  args.map((n) => Number(n.toFixed(4))).join(" ");

// A PDF text string with a UTF-16BE byte order mark. No user text enters PDF syntax.
const text = (value: string) =>
  `<FEFF${value
    .split("")
    .map((c) => c.charCodeAt(0).toString(16).padStart(4, "0"))
    .join("")}>`;

function uri(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error("Invalid print link");
  return `(${url.href.replace(/[\\()]/g, "\\$&")})`;
}

function stream(data: Blob, attributes = "") {
  return new Blob([
    `<< ${attributes} /Length ${data.size} >>\nstream\n`,
    data,
    "\nendstream",
  ]);
}

function file(objects: (string | Blob)[]) {
  const header = new Blob(["%PDF-1.7\n%âãÏÓ\n"]);
  const chunks = [header];
  let offset = header.size;
  const xref = ["0000000000 65535 f "];
  for (const object of objects) {
    xref.push(`${String(offset).padStart(10, "0")} 00000 n `);
    const chunk = new Blob([`${chunks.length} 0 obj\n`, object, "\nendobj\n"]);
    chunks.push(chunk);
    offset += chunk.size;
  }
  const end = `xref\n0 ${xref.length}\n${xref.join("\n")}\ntrailer\n<< /Size ${xref.length} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${offset}\n%%EOF\n`;
  return new Blob([...chunks, end], { type: "application/pdf" });
}

// All sheet measurements are in 72 pt/in. The marks never cross the artwork.
const cardWidth = 3.5 * 72;
const cardHeight = 2 * 72;
function cropMarks(left: number, bottom: number) {
  const lines = ["0.45 G 0.35 w"];
  const tick = (x: number, y: number, dx: number, dy: number) =>
    lines.push(
      `${numbers(x + dx * 3, y + dy * 3)} m ${numbers(x + dx * 12, y + dy * 12)} l`,
    );
  for (let col = 0; col <= 2; col++) {
    const x = left + col * cardWidth;
    tick(x, bottom, 0, -1);
    tick(x, bottom + 5 * cardHeight, 0, 1);
  }
  for (let row = 0; row <= 5; row++) {
    const y = bottom + row * cardHeight;
    tick(left, y, -1, 0);
    tick(left + 2 * cardWidth, y, 1, 0);
  }
  return [...lines, "S"];
}

/** Place the same lossless RGB image once per copy, with its own clickable areas. */
export function pdfPage(
  layout: PrintLayout,
  title: string,
  image: { width: number; height: number; data: Blob },
  [vx, vy, vw, vh]: Rect,
  targets: readonly Placement[],
) {
  const sheet = layout.startsWith("cards-");
  const bleed = layout === "card-bleed" ? 72 / 8 : 0;
  const card = layout === "card" || bleed > 0;
  const [width, height] = card
    ? [cardWidth + 2 * bleed, cardHeight + 2 * bleed]
    : layout.endsWith("a4")
      ? [(210 * 72) / 25.4, (297 * 72) / 25.4]
      : [612, 792];
  const cols = sheet ? 2 : 1;
  const rows = sheet ? 5 : 1;
  // Reserve a quarter inch all around posters. Cards always trim to 3½ by 2 inches.
  const cellWidth = sheet ? cardWidth : card ? width : width - 36;
  const cellHeight = sheet ? cardHeight : card ? height : height - 36;
  const boxes = bleed
    ? `/TrimBox [${numbers(bleed, bleed, width - bleed, height - bleed)}] /BleedBox [0 0 ${numbers(width, height)}] `
    : "";
  const left = (width - cols * cellWidth) / 2;
  const bottom = (height - rows * cellHeight) / 2;
  const scale = Math.min(cellWidth / vw, cellHeight / vh);
  const w = vw * scale;
  const h = vh * scale;
  const content = sheet ? cropMarks(left, bottom) : [];
  const annotations: string[] = [];
  for (let i = 0; i < cols * rows; i++) {
    const x = left + (i % cols) * cellWidth + (cellWidth - w) / 2;
    const y = bottom + Math.floor(i / cols) * cellHeight + (cellHeight - h) / 2;
    content.push(`q ${numbers(w, 0, 0, h, x, y)} cm /Art Do Q`);
    for (const {
      box: [bx, by, bw, bh],
      label,
      url,
    } of targets) {
      // SVG coordinates start at the top left, PDF at the bottom left.
      const l = bx - vx;
      const b = vh - (by - vy + bh);
      if (l < 0 || b < 0 || l + bw > vw || b + bh > vh)
        throw new Error("Link outside artwork");
      const area = numbers(
        x + l * scale,
        y + b * scale,
        x + (l + bw) * scale,
        y + (b + bh) * scale,
      );
      annotations.push(
        `<< /Type /Annot /Subtype /Link /Rect [${area}] /Border [0 0 0] /Contents ${text(label)} /A << /S /URI /URI ${uri(url)} >> >>`,
      );
    }
  }
  const refs = annotations.map((_, i) => `${i + 7} 0 R`).join(" ");
  return file([
    "<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${numbers(width, height)}] ${boxes}/Resources << /XObject << /Art 4 0 R >> >> /Contents 5 0 R /Annots [${refs}] >>`,
    stream(
      image.data,
      `/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Interpolate false /Filter /FlateDecode`,
    ),
    stream(new Blob([content.join("\n")])),
    `<< /Title ${text(title)} >>`,
    ...annotations,
  ]);
}
