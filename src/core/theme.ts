import { isColor, palette } from "../../packages/ui/src/palette.ts";
import { cookieDomain, hostMode } from "../hosts.ts";
import { APP_ACCENT, APP_DEFAULT_ACCENTS, type Product } from "./app-names.ts";
import {
  EDITIONS,
  type Edition,
  editionAvailable,
  editionNames,
  isEdition,
} from "./editions.ts";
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

export function readTheme(
  cookies: string | null,
  preference: Preference = "theme",
): Theme {
  const key = `sharpen_${preference}`;
  const matches = cookies
    ?.split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${key}=`));
  const value =
    matches?.length === 1 ? matches[0]?.slice(key.length + 1) : undefined;
  return isTheme(value) ? value : "app";
}

export function readAppearance(request: Request) {
  const cookies = request.headers.get("Cookie");
  return { theme: readTheme(cookies), iconChoice: readTheme(cookies, "icon") };
}
export type Appearance = ReturnType<typeof readAppearance>;

/** One harmless choice shared by the product hosts. Never persist team
 * identities, club details or a user's custom color. */
export function themeCookie(
  choice: Theme,
  url: URL,
  preference: Preference = "theme",
) {
  const domain = cookieDomain(url.hostname);
  const secure =
    url.protocol === "https:" || hostMode(url.hostname) === "production";
  return [
    `sharpen_${preference}=${isTheme(choice) ? choice : "app"}`,
    domain && `Domain=${domain}`,
    "Path=/",
    "Max-Age=31536000",
    secure && "Secure",
    "SameSite=Lax",
  ]
    .filter(Boolean)
    .join("; ");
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

export {
  contrast,
  contrastingInk,
  isColor,
  palette,
  TEAL,
} from "../../packages/ui/src/palette.ts";
