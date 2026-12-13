import { encode, QrCodeDataType } from "uqr";
import { APP_ACCENT, APP_SNOW, APP_THEME } from "./core/app-names.ts";
import { contrast, isColor, palette } from "./core/theme.ts";
import { InputError } from "./errors.ts";
import digits from "./label-digits.json" with { type: "json" };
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

const colors = {
  dark: { paper: APP_THEME, dots: APP_ACCENT, ink: APP_SNOW },
  light: { paper: "#ffffff", dots: "#000000", ink: "#000000" },
} as const;

export function qrSvg(
  code: string,
  origin = CANONICAL_ORIGIN,
  theme: LabelTheme = "dark",
) {
  const { paper, dots } = colors[theme];
  // Uppercase is valid URL syntax and lets QR use its denser alphanumeric mode.
  // Never change case on a development origin's path or an opaque code.
  const target =
    origin === CANONICAL_ORIGIN
      ? `${origin.toUpperCase()}/S/${code}`
      : labelUrl(code, origin);
  const qr = encode(target, { ecc: "H", border: 4, boostEcc: false });
  // Fractional printer pixels can leave seams across the solid finder squares.
  const modules: string[] = [];
  for (let y = 0; y < qr.size; y++)
    for (let x = 0; x < qr.size; x++)
      if (qr.data[y]?.[x])
        modules.push(
          `<rect x="${x}" y="${y}" width="1" height="1"${qr.types[y]?.[x] === QrCodeDataType.Data ? ' rx="0.12"' : ""}/>`,
        );
  const center = qr.size / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${qr.size} ${qr.size}" width="480" height="480"><rect width="${qr.size}" height="${qr.size}" fill="${paper}"/><g fill="${dots}" shape-rendering="crispEdges">${modules.join("")}</g><rect x="${center - 3.5}" y="${center - 3.5}" width="7" height="7" rx="1" fill="${paper}"/><image x="${center - 2.5}" y="${center - 2.5}" width="5" height="5" href="data:image/png;base64,${theme === "light" ? icon.light : icon.data}"/></svg>`;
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

// A printer may ignore embedded fonts. Draw the same tabular Archivo figures
// as JerseyDisc, preserving every digit and keeping old text labels printable.
function jerseyLine(
  value: string,
  x: number,
  baseline: number,
  height: number,
  room: number,
  fill: string,
) {
  if (!value) return { svg: "", width: 0 };
  if (!/^\d{1,2}$/.test(value)) {
    const size = Math.min(height * 1.35, room / value.length);
    return {
      svg: svgText(
        value,
        x,
        baseline,
        size,
        room,
        `fill="${fill}" font-weight="bold"`,
      ),
      width: size * value.length,
    };
  }
  const scale = height / digits.height;
  const figures = Array.from(
    value,
    (digit, index) =>
      `<path transform="translate(${index * digits.advance} 0)" d="${digits.paths[Number(digit)]}"/>`,
  ).join("");
  return {
    svg: `<g role="img" aria-label="Jersey ${value}" transform="translate(${x} ${baseline - height}) scale(${scale})" fill="${fill}"><title>Jersey ${value}</title>${figures}</g>`,
    width: scale * digits.advance * value.length,
  };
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
  const { paper, dots, ink } = colors[theme];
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
    const rowEnd = number || hasLogo ? side * 0.49 : side * 0.35;
    const jersey = jerseyLine(
      number,
      textX,
      rowEnd,
      logoSize,
      room - (hasLogo ? logoSize + 14 : 0),
      dots,
    );
    const mark = hasLogo
      ? `<image x="${textX + (number ? jersey.width + 14 : 0)}" y="${rowEnd - logoSize}" width="${logoSize}" height="${logoSize}" href="${xml(logoData)}"/>`
      : "";
    const teamColor = profile.team?.label_color;
    const teamAccent =
      theme === "dark" && isColor(teamColor)
        ? contrast(paper, teamColor) >= 4.5
          ? teamColor
          : palette(teamColor)["--accent"]
        : dots;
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
    player = jersey.svg + mark + name + team;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width * 10} ${side}"><title>${xml(profile?.person.name || label)} skate label</title><rect width="100%" height="100%" rx="15" fill="${paper}"/>${qr}<g fill="${ink}" font-family="Arial,sans-serif">${codeLine}${player}</g></svg>`;
}
