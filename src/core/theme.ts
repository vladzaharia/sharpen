import { isColor, TEAL } from "../../packages/ui/src/palette.ts";
import { cookieDomain, hostMode } from "../hosts.ts";
import { APP_ACCENT, APP_DEFAULT_ACCENTS, type AppId } from "./app-names.ts";

export const THEMES = {
  app: "App color",
  team: "Team color",
  lime: "Lime",
  teal: "Teal",
} as const;

export type Theme = keyof typeof THEMES;
export type Product = AppId | "launcher";
export type TeamColor = { id: string; color?: string | null };

export function isTheme(value: unknown): value is Theme {
  return typeof value === "string" && Object.hasOwn(THEMES, value);
}

const PREFERENCE = "sharpen_theme";

export function readTheme(cookies: string | null): Theme {
  const matches = cookies
    ?.split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${PREFERENCE}=`));
  const value =
    matches?.length === 1
      ? matches[0]?.slice(PREFERENCE.length + 1)
      : undefined;
  return isTheme(value) ? value : "app";
}

/** One harmless choice shared by the product hosts. Never persist team
 * identities, club details or a user's custom color. */
export function themeCookie(choice: Theme, url: URL) {
  const domain = cookieDomain(url.hostname);
  const secure =
    url.protocol === "https:" || hostMode(url.hostname) === "production";
  return [
    `${PREFERENCE}=${isTheme(choice) ? choice : "app"}`,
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
export function activeTeamColor(
  teams?: readonly TeamColor[],
  selected?: string | null,
) {
  if (!teams || selected === null) return;
  const active =
    selected === undefined ? teams : teams.filter(({ id }) => id === selected);
  const team = active.length === 1 ? active[0] : undefined;
  return team?.id && isColor(team.color) ? team.color : undefined;
}

export function themeColor(app: Product, choice: Theme, team?: string) {
  if (choice === "teal") return TEAL;
  if (choice === "lime") return APP_ACCENT;
  if (choice === "team" && isColor(team)) return team.toLowerCase();
  return APP_DEFAULT_ACCENTS[app];
}

export {
  contrast,
  contrastingInk,
  isColor,
  palette,
  TEAL,
} from "../../packages/ui/src/palette.ts";
