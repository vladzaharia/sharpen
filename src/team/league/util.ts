import { Temporal } from "@js-temporal/polyfill";

export { sha256Hex } from "../../sha256.ts";

/** Splits CSV text into rows of fields: quoted fields, doubled quotes, embedded commas and line breaks, a leading BOM, LF or CRLF. Blank lines are dropped. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let started = false;
  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    if (row.length > 1 || row[0]?.trim() !== "") rows.push(row);
    row = [];
    started = false;
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i] as string;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && !started) {
      quoted = true;
      started = true;
    } else if (c === ",") {
      endField();
      started = false;
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      endRow();
    } else {
      field += c;
      started = true;
    }
  }
  if (field !== "" || row.length > 0) endRow();
  return rows;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** Decodes the named and numeric entities the league pages use. Unknown entities are left as written. */
export function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi,
    (whole, dec?: string, hex?: string, name?: string) => {
      const code = dec ? Number(dec) : hex ? Number.parseInt(hex, 16) : null;
      if (code !== null) {
        return code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : whole;
      }
      return ENTITIES[(name as string).toLowerCase()] ?? whole;
    },
  );
}

/** Each `<…>` replaced by `by`, in one pass: an unfinished `<` and what follows it stay. */
export function stripTags(text: string, by: string): string {
  let out = "";
  let from = 0;
  for (let lt = text.indexOf("<"); lt >= 0; lt = text.indexOf("<", from)) {
    const gt = text.indexOf(">", lt + 1);
    if (gt < 0) break;
    out += text.slice(from, lt) + by;
    from = gt + 1;
  }
  return out + text.slice(from);
}

/** The text of an HTML fragment: tags dropped, entities decoded, whitespace collapsed. */
export function htmlText(fragment: string): string {
  return decodeEntities(stripTags(fragment, " ")).replace(/\s+/g, " ").trim();
}

/** The key a name without a league id is stored under: case, accents, punctuation and spacing do not matter. */
export function normalizeName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** The player ref of a person given by league id or by name. */
export function playerRefOf(idOrName: string): string {
  const value = idOrName.trim();
  return /^\d+$/.test(value) ? value : `name:${normalizeName(value)}`;
}

const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

function isoDate(year: number, month: number, day: number): string | null {
  try {
    return Temporal.PlainDate.from(
      { year, month, day },
      { overflow: "reject" },
    ).toString();
  } catch {
    return null;
  }
}

/** "Sep 2, 2026", "9/2/2026" or "2026-09-02" to "2026-09-02"; null when it is not a real date. */
export function parseLocalDate(text: string): string | null {
  const value = text.trim();
  let m = /^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})$/.exec(value);
  if (m) {
    const month = MONTHS.indexOf((m[1] as string).toLowerCase()) + 1;
    return month ? isoDate(Number(m[3]), month, Number(m[2])) : null;
  }
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (m) return isoDate(Number(m[3]), Number(m[1]), Number(m[2]));
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (m) return isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
  return null;
}

/** "8:15 PM" or "20:15" to "20:15"; null when it is not a real time. */
export function parseLocalClock(text: string): string | null {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?$/.exec(text.trim());
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  if (minute > 59) return null;
  if (m[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0);
  } else if (hour > 23) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export const LOGO_MAX_BYTES = 256 * 1024;
export const LOGO_MIN_SIDE = 16;
export const LOGO_MAX_SIDE = 1024;

/** Width and height read from the file's own header; null when the header does not hold them. */
export function imageSize(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  const b = (i: number) => bytes[i] ?? 0;
  const be32 = (i: number) =>
    ((b(i) << 24) | (b(i + 1) << 16) | (b(i + 2) << 8) | b(i + 3)) >>> 0;
  if (b(0) === 0x89 && b(1) === 0x50) {
    // PNG: the IHDR chunk comes first.
    if (bytes.length < 24 || be32(12) !== 0x49484452) return null;
    return { width: be32(16), height: be32(20) };
  }
  if (b(0) === 0x47 && b(1) === 0x49) {
    if (bytes.length < 10) return null;
    return { width: b(6) | (b(7) << 8), height: b(8) | (b(9) << 8) };
  }
  if (b(0) === 0xff && b(1) === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (b(i) !== 0xff) {
        i++;
        continue;
      }
      const marker = b(i + 1);
      if (marker === 0xff) {
        i++;
        continue;
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        i += 2;
        continue;
      }
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      )
        return {
          height: (b(i + 5) << 8) | b(i + 6),
          width: (b(i + 7) << 8) | b(i + 8),
        };
      i += 2 + ((b(i + 2) << 8) | b(i + 3));
    }
  }
  return null;
}

/** Why league image bytes may not go further (the store's thumbnails, a Discord emoji), or null. Size and dimensions come from the bytes, never from the league's headers. */
export function imageProblem(bytes: Uint8Array): string | null {
  if (bytes.length > LOGO_MAX_BYTES) return "too large";
  const size = imageSize(bytes);
  if (!size) return "no dimensions";
  if (
    size.width < LOGO_MIN_SIDE ||
    size.height < LOGO_MIN_SIDE ||
    size.width > LOGO_MAX_SIDE ||
    size.height > LOGO_MAX_SIDE
  )
    return "bad dimensions";
  if (bytes[0] === 0xff && jpegScans(bytes) > LOGO_MAX_SCANS)
    return "too many scans";
  if (bytes[0] === 0x47 && !gifFits(bytes, size))
    return "a frame outside the image";
  return null;
}
/** An ordinary progressive JPEG has about ten. Each one is a pass over the whole image. */
const LOGO_MAX_SCANS = 32;
function jpegScans(bytes: Uint8Array) {
  let scans = 0;
  for (let i = 0; i + 1 < bytes.length; i++)
    if (bytes[i] === 0xff && bytes[i + 1] === 0xda) scans++;
  return scans;
}
/** Every frame of a GIF lies inside the size its header states, and the file reads to its end. */
function gifFits(bytes: Uint8Array, size: { width: number; height: number }) {
  const b = (i: number) => bytes[i] ?? 0;
  const table = (flags: number) =>
    flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0;
  const skip = (i: number) => {
    while (i < bytes.length && b(i)) i += b(i) + 1;
    return i + 1;
  };
  let frames = 0;
  for (let i = 13 + table(b(10)); i < bytes.length; ) {
    if (b(i) === 0x3b) break;
    if (b(i) === 0x21) i = skip(i + 2);
    else if (b(i) === 0x2c) {
      const at = (n: number) => b(i + n) | (b(i + n + 1) << 8);
      if (at(1) + at(5) > size.width || at(3) + at(7) > size.height)
        return false;
      frames++;
      i = skip(i + 11 + table(b(i + 9)));
    } else return false;
  }
  return frames > 0;
}
