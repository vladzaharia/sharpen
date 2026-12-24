import {
  accentColors,
  paintColors,
  paintVariables,
} from "../../packages/ui/src/paint.ts";
import { isColor, palette } from "../../packages/ui/src/palette.ts";
import { colors, fixed, type Neutrals } from "../../packages/ui/src/tokens.ts";
import { cookieDomain, hostMode } from "../hosts.ts";
import { APP_ACCENT, APP_DEFAULT_ACCENTS, type Product } from "./app-names.ts";
import {
  EDITIONS,
  type Edition,
  editionAvailable,
  editionNames,
  isEdition,
} from "./editions.ts";
import { today, type Worn, worn } from "./holidays.ts";
import { type JerseyColors, jerseyColors } from "./jerseys.ts";
import { teamTheme } from "./team-theme.ts";

export const THEMES = {
  app: "App color",
  lime: "Sharpen",
  team: "Team color",
  "team-light": "Team light",
  "team-dark": "Team dark",
  ...(Object.fromEntries(
    editionNames.map((id) => [id, EDITIONS[id].label]),
  ) as Record<Edition, string>),
} as const;

export type Theme = keyof typeof THEMES;
export const standardThemes = (Object.keys(THEMES) as Theme[]).filter(
  (value) => !isEdition(value),
);
export type { Product };
export type TeamPalette = {
  color?: string | null;
  jerseyColors?: JerseyColors;
};
export type TeamColor = TeamPalette & { id: string };

export function isTheme(value: unknown, now = Date.now()): value is Theme {
  return (
    typeof value === "string" &&
    Object.hasOwn(THEMES, value) &&
    (!isEdition(value) || editionAvailable(value, now))
  );
}

export type Preference = "theme" | "icon";

/** A cookie sent once. Twice is a cookie nobody here wrote. */
function cookie(cookies: string | null, key: string) {
  const matches = cookies
    ?.split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${key}=`));
  return matches?.length === 1 ? matches[0]?.slice(key.length + 1) : undefined;
}

export function readTheme(
  cookies: string | null,
  preference: Preference = "theme",
): Theme {
  const value = cookie(cookies, `sharpen_${preference}`);
  return isTheme(value) ? value : "app";
}

export function readHolidayMark(cookies: string | null) {
  return cookie(cookies, "sharpen_holiday") ?? null;
}

/** A chosen theme, or what a page is dressed in for one visitor today. */
export type Shown = Theme | Worn;
export const themeOf = (shown: Shown) =>
  typeof shown === "string" ? shown : shown.theme;

/** Today in the time zone Cloudflare sees. Nothing is looked up. */
export function dateOf(request: Request, now = Date.now()) {
  const cf = request.cf as { timezone?: string } | undefined;
  return today(cf?.timezone, now);
}

export function readWorn(request: Request, now = Date.now()) {
  const cookies = request.headers.get("Cookie");
  return worn({
    choice: readTheme(cookies),
    mark: readHolidayMark(cookies),
    date: dateOf(request, now),
  });
}

export function readAppearance(request: Request) {
  return { theme: readWorn(request) };
}
export type Appearance = ReturnType<typeof readAppearance>;

/** One harmless choice shared by the product hosts. Never persist team
 * identities, club details or a user's custom color. */
function shared(pair: string, seconds: number, url: URL) {
  const domain = cookieDomain(url.hostname);
  const secure =
    url.protocol === "https:" || hostMode(url.hostname) === "production";
  return [
    pair,
    domain && `Domain=${domain}`,
    "Path=/",
    `Max-Age=${seconds}`,
    secure && "Secure",
    "SameSite=Lax",
  ]
    .filter(Boolean)
    .join("; ");
}

export function themeCookie(choice: Theme, url: URL) {
  const theme = isTheme(choice) ? choice : "app";
  return shared(`sharpen_theme=${theme}`, 31536000, url);
}

/** Which holiday was announced or turned off. It outlives the year it names. */
export function holidayCookie(mark: string, url: URL) {
  return shared(`sharpen_holiday=${mark}`, 400 * 86400, url);
}

/** Only call with this viewer's authorized teams for the current club.
 * Null explicitly means no team (e.g. All teams). Never guess from a row. */
export function activeTeam(
  teams?: readonly TeamColor[],
  selected?: string | null,
) {
  if (!teams || selected === null) return;
  const active =
    selected === undefined ? teams : teams.filter(({ id }) => id === selected);
  const team = active.length === 1 ? active[0] : undefined;
  return team?.id ? team : undefined;
}

export function activeTeamColor(
  teams?: readonly TeamColor[],
  selected?: string | null,
) {
  const team = activeTeam(teams, selected);
  return isColor(team?.color) ? team.color : undefined;
}

export function themeColor(app: Product, choice: Theme, team?: string) {
  if (isEdition(choice)) return EDITIONS[choice].primary;
  if (choice === "lime") return APP_ACCENT;
  if (choice === "team" && isColor(team)) return team.toLowerCase();
  return APP_DEFAULT_ACCENTS[app];
}

export type ProductPalette = ReturnType<typeof palette> &
  Partial<ReturnType<typeof teamTheme>>;

/** Show the canvas, accent and text of a jersey scheme at picker size.
 * Keep the single-color team label a solid swatch. */
export function jerseySwatch(colors: ProductPalette) {
  const background = colors["--ground"];
  if (!background) return;
  const primary = colors["--primary-edge"];
  const ink = colors["--snow"];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 26 26"><path fill="${background}" d="M0 0h26v26H0z"/><path fill="${primary}" d="M0 21L26 8v18H0z"/><path fill="${ink}" d="M0 17L26 4v2L0 19z"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
export function productPalette(
  app: Product,
  choice: Theme,
  team?: TeamPalette,
): ProductPalette {
  const label = team?.color;
  if (isEdition(choice)) {
    const { primary, background } = EDITIONS[choice];
    return teamTheme(
      {
        home: { primary, secondary: background },
        away: { primary: background, secondary: background },
      },
      "dark",
      primary,
    );
  }
  if (choice === "team-light" || choice === "team-dark") {
    let colors = jerseyColors(team?.jerseyColors);
    if (!colors) {
      // A legacy label or the app accent can seed both schemes without
      // inventing a jersey or leaking another team's colors.
      const fallback = isColor(label) ? label : APP_DEFAULT_ACCENTS[app];
      const pair = { primary: fallback, secondary: fallback };
      colors = { home: pair, away: pair };
    }
    return teamTheme(colors, choice === "team-light" ? "light" : "dark");
  }
  return palette(themeColor(app, choice, label ?? undefined));
}

/** Until the team is known its page has no color of its own, and never the
 * app's: the ink of its ground stands in. */
export const startingTeam = (choice: Theme): TeamPalette => ({
  color: choice === "team-light" ? fixed.black : colors.snow,
});

/** What a theme hands to the token rules. */
export function themeVariables(
  app: Product,
  choice: Theme,
  team?: TeamPalette,
): Record<string, string> {
  const tokens = productPalette(app, choice, team);
  // A field can be too dark as a line, so the line has its own tone.
  const accent = tokens["--ground"]
    ? tokens["--accent"]
    : tokens["--primary-edge"];
  const field = tokens["--field"] ?? tokens["--primary"];
  const own = {
    ground: tokens["--ground"],
    surface: tokens["--surface"],
    raised: tokens["--raised"],
    steel: tokens["--steel"],
    rule: tokens["--rule"],
    waiting: tokens["--surface"],
    snow: tokens["--snow"],
    frost: tokens["--frost"],
    muted: tokens["--muted"],
    "line-strong": tokens["--line-strong"],
    success: tokens["--completed"],
    go: tokens["--go"],
    warning: tokens["--warning"],
    danger: tokens["--danger"],
    "tone-success": tokens["--tone-success"],
    "tone-warning": tokens["--tone-warning"],
    "tone-error": tokens["--tone-error"],
    "segment-active": tokens["--segment-active"],
    "ice-line": tokens["--ice-line"],
    "danger-fill-hover": tokens["--danger-fill-hover"],
  } satisfies Record<keyof Neutrals | keyof typeof colors, string | undefined> &
    Record<string, string | undefined>;
  return {
    // Only tokens-old.css reads these.
    "--theme-primary": tokens["--primary"],
    "--theme-primary-ink": accentColors(tokens["--primary"]).ink,
    "--theme-primary-hover": tokens["--primary-hover"],
    "--theme-selected-hover": tokens["--selected-hover"],
    "--theme-accent": accent,
    "--theme-on-accent": paintColors(accent).ink,
    "--theme-accent-tint": tokens["--selected"],
    ...paintVariables(accentColors(field), "--theme-paint"),
    ...Object.fromEntries(
      Object.entries(own).flatMap(([name, value]) =>
        value ? [[`--theme-${name}`, value]] : [],
      ),
    ),
  };
}

export {
  contrast,
  contrastingInk,
  isColor,
  palette,
  TEAL,
} from "../../packages/ui/src/palette.ts";
