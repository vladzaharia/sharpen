import { encode, QrCodeDataType } from "uqr";
import { InputError } from "./errors.ts";
import font from "./jersey-font.json" with { type: "json" };
import icon from "./label-icon.json" with { type: "json" };
import { CANONICAL_ORIGIN } from "./origin.ts";
import type { Profile } from "./profiles";

export type LabelVariant = "compact" | "player" | "team";
export type LabelHeight = 1 | 1.25 | 1.5;
export const labelSize = (variant: LabelVariant, height: LabelHeight = 1.25) =>
  [
    height * 25.4 +
      (variant === "player" ? 25.4 : variant === "team" ? 38.1 : 0),
    height * 25.4,
  ] as const;
export const labelUrl = (code: string, origin = CANONICAL_ORIGIN) =>
  `${origin}/s/${code}`;
// The code in a scanned label URL, or undefined for any other origin or path.
export function labelCode(text: string, origins: string[]) {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  if (!origins.includes(url.origin)) return undefined;
  return /^\/s\/([0-9A-HJKMNP-TV-Z]{12})$/i
    .exec(url.pathname)?.[1]
    ?.toUpperCase();
}
const xml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[c] ?? c,
  );

export type LabelTheme = "dark" | "light";

export function qrSvg(
  code: string,
  origin = CANONICAL_ORIGIN,
  theme: LabelTheme = "dark",
) {
  const paper = theme === "light" ? "#ffffff" : "#0b1118";
  const dots = theme === "light" ? "#000000" : "#28a07c";
  // Uppercase is valid URL syntax and lets QR use its denser alphanumeric mode.
  // Never change case on a development origin's path or an opaque code.
  const target =
    origin === CANONICAL_ORIGIN
      ? `${origin.toUpperCase()}/S/${code}`
      : labelUrl(code, origin);
  const qr = encode(target, { ecc: "H", border: 4, boostEcc: false });
  const modules: string[] = [];
  for (let y = 0; y < qr.size; y++)
    for (let x = 0; x < qr.size; x++)
      if (qr.data[y]?.[x])
        modules.push(
          `<rect x="${x}" y="${y}" width="1" height="1"${qr.types[y]?.[x] === QrCodeDataType.Data ? ' rx="0.12"' : ""}/>`,
        );
  const center = qr.size / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${qr.size} ${qr.size}" width="480" height="480"><rect width="${qr.size}" height="${qr.size}" fill="${paper}"/><g fill="${dots}">${modules.join("")}</g><rect x="${center - 3.5}" y="${center - 3.5}" width="7" height="7" rx="1" fill="${paper}"/><image x="${center - 2.5}" y="${center - 2.5}" width="5" height="5" href="data:image/png;base64,${theme === "light" ? icon.light : icon.data}"/></svg>`;
}

function svgText(
  value: string,
  x: number,
  y: number,
  size: number,
  width: number,
  attrs = "",
) {
  return `<text x="${x}" y="${y}" font-size="${size}"${value.length * size * 0.57 > width ? ` textLength="${width}" lengthAdjust="spacingAndGlyphs"` : ""} ${attrs}>${xml(value)}</text>`;
}
export function labelSvg(
  profile: Profile | null,
  code: string,
  variant: LabelVariant,
  logoData?: string,
  origin = CANONICAL_ORIGIN,
  labelHeight: LabelHeight = 1.25,
  label = "Skates",
  theme: LabelTheme = "dark",
) {
  if (profile && !profile.codes.some((c) => c.code === code))
    throw new InputError("QR code not found.");
  if (variant !== "compact" && !profile?.registered_at)
    throw new InputError(
      "Assign a registered profile before printing a player label.",
    );
  if (variant === "team" && !profile?.team?.logo_emoji_id)
    throw new InputError("Add a team logo before printing a team label.");
  const [width, height] = labelSize(variant, labelHeight);
  const light = theme === "light";
  const color = light ? "#ffffff" : "#0b1118";
  const ink = light ? "#000000" : "#e9f0f3";
  const teamAccent = light
    ? "#000000"
    : (profile?.team?.label_color ?? "#28a07c");
  const side = height * 10;
  const qrSize = side - 34;
  const qr = qrSvg(code, origin, theme).replace(
    'width="480" height="480"',
    `x="17" y="4" width="${qrSize}" height="${qrSize}"`,
  );
  const textX = side + 6;
  const room = width * 10 - textX - 20;
  const codeLine = svgText(
    code,
    side / 2,
    side * 0.94,
    side * 0.052,
    side - 36,
    'text-anchor="middle" font-family="monospace" letter-spacing="1"',
  );
  let player = "";
  if (variant !== "compact" && profile) {
    const number = profile.person.number;
    const logoSize = side * 0.26;
    const hasLogo = variant === "team" && logoData;
    const numberSize = Math.min(
      side * 0.35,
      room / Math.max(1, number.length * 0.72),
    );
    const rowEnd = number || hasLogo ? side * 0.49 : side * 0.35;
    const jersey = svgText(
      number,
      textX,
      rowEnd,
      numberSize,
      room,
      `font-family="&apos;Jersey 93&apos;,sans-serif" fill="${light ? "#000000" : "#28a07c"}"`,
    );
    const mark = hasLogo
      ? `<image x="${textX + Math.min(room - logoSize, number.length * numberSize * 0.68 + (number ? 14 : 0))}" y="${rowEnd - logoSize}" width="${logoSize}" height="${logoSize}" href="${xml(logoData || "")}"/>`
      : "";
    const name = svgText(
      profile.person.name,
      textX,
      rowEnd + side * 0.19,
      side * 0.095,
      room,
      'font-weight="bold"',
    );
    const team = svgText(
      profile.team_name,
      textX,
      rowEnd + side * 0.31,
      side * 0.069,
      room,
      `fill="${teamAccent}"`,
    );
    player = jersey + mark + name + team;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width * 10} ${side}"><title>${xml(profile?.person.name || label)} skate label</title><defs><style>@font-face{font-family:"Jersey 93";font-weight:400;src:url(data:font/ttf;base64,${font.data}) format('truetype')}</style></defs><rect width="100%" height="100%" rx="15" fill="${color}"/>${qr}<g fill="${ink}" font-family="Arial,sans-serif">${codeLine}${player}</g></svg>`;
}
