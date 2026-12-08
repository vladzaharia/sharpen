import { encode, QrCodeDataType } from "uqr";
import { InputError } from "./errors.ts";
import font from "./jersey-font.json" with { type: "json" };
import icon from "./label-icon.json" with { type: "json" };
import type { Profile } from "./profiles";

export type LabelVariant = "compact" | "player" | "team";
export type LabelHeight = 1 | 1.25 | 1.5;
export const labelSize = (variant: LabelVariant, height: LabelHeight = 1.25) =>
  [
    height * 25.4 +
      (variant === "player" ? 25.4 : variant === "team" ? 38.1 : 0),
    height * 25.4,
  ] as const;
export const labelUrl = (code: string, origin = "https://sharpen.vlad.gg") =>
  `${origin}/s/${code}`;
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

export function qrSvg(code: string, origin = "https://sharpen.vlad.gg") {
  // Uppercase is valid URL syntax and lets QR use its denser alphanumeric mode.
  // Never change case on a development origin's path or an opaque code.
  const target = labelUrl(code, origin).replace(
    /^https:\/\/sharpen\.vlad\.gg\/s\//,
    "HTTPS://SHARPEN.VLAD.GG/S/",
  );
  const qr = encode(target, { ecc: "H", border: 4, boostEcc: false });
  const modules: string[] = [];
  for (let y = 0; y < qr.size; y++)
    for (let x = 0; x < qr.size; x++)
      if (qr.data[y]?.[x])
        modules.push(
          `<rect x="${x}" y="${y}" width="1" height="1"${qr.types[y]?.[x] === QrCodeDataType.Data ? ' rx="0.12"' : ""}/>`,
        );
  const center = qr.size / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${qr.size} ${qr.size}" width="480" height="480"><rect width="${qr.size}" height="${qr.size}" fill="white"/><g fill="#102236">${modules.join("")}</g><rect x="${center - 3.5}" y="${center - 3.5}" width="7" height="7" rx="1" fill="white"/><image x="${center - 2.5}" y="${center - 2.5}" width="5" height="5" href="data:image/png;base64,${icon.data}"/></svg>`;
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
  origin = "https://sharpen.vlad.gg",
  labelHeight: LabelHeight = 1.25,
  label = "Skates",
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
  const color =
    variant === "team" ? (profile?.team?.label_color ?? "#C3E8DE") : "#FFFFFF";
  const hex = color.slice(1);
  const light =
    [0, 2, 4].reduce(
      (sum, i) => sum + Number.parseInt(hex.slice(i, i + 2), 16),
      0,
    ) > 384;
  const ink = light ? "#102236" : "#FFFFFF";
  const side = height * 10;
  const qr = qrSvg(code, origin).replace(
    'width="480" height="480"',
    `x="17" y="4" width="${side - 34}" height="${side - 34}"`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width * 10} ${height * 10}"><title>${xml(profile?.person.name || label)} skate label</title><defs><style>@font-face{font-family:Graduate;src:url(data:font/ttf;base64,${font.data}) format('truetype')}</style></defs><rect width="100%" height="100%" rx="15" fill="${color}"/>${qr}<g fill="${ink}" font-family="Arial,sans-serif">${svgText(code, side / 2, side - 12, 11, side - 40, 'text-anchor="middle" letter-spacing="1.5"')}${variant !== "compact" && profile ? `${svgText(profile.person.number, side, side * 0.4, side * 0.34, 200, 'font-family="Graduate,serif"')}${svgText(profile.person.name, side, side * 0.62, 23, width * 10 - side - 22)}${svgText(profile.team_name, side, side * 0.77, 17, width * 10 - side - 22)}` : ""}</g>${variant === "team" && logoData ? `<image x="${width * 10 - 130}" y="16" width="110" height="110" href="${xml(logoData)}"/>` : ""}</svg>`;
}
