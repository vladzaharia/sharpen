import { isColor } from "../../packages/ui/src/palette.ts";

export const JERSEY_SIDES = ["home", "away"] as const;
export type JerseySide = (typeof JERSEY_SIDES)[number];
export type JerseyPair = { primary: string; secondary: string };
export type JerseyColors = Record<JerseySide, JerseyPair>;
export const SIGN_IN_JERSEYS = {
  app: "App colors",
  random: "Random",
  next: "Next game",
} as const;
export type JerseySettings = {
  jerseyColors: JerseyColors;
  loginJersey: keyof typeof SIGN_IN_JERSEYS;
};
export type JerseyHint = {
  jerseyColors: JerseyColors;
  expectedSide?: JerseySide;
};

/** Rebuild the four values in a stable order. No other fields cross a
 * boundary with them, including when importing a film hint. */
export function jerseyColors(value: unknown): JerseyColors | undefined {
  const { home, away } = (value ?? {}) as Partial<JerseyColors>;
  if (
    !isColor(home?.primary) ||
    !isColor(home?.secondary) ||
    !isColor(away?.primary) ||
    !isColor(away?.secondary)
  )
    return;
  const pair = (p: JerseyPair) => ({
    primary: p.primary.toLowerCase(),
    secondary: p.secondary.toLowerCase(),
  });
  return { home: pair(home), away: pair(away) };
}

export function jerseySettings(value: unknown): JerseySettings | undefined {
  const input = (value ?? {}) as Partial<JerseySettings>;
  const colors = jerseyColors(input.jerseyColors);
  const mode = input.loginJersey;
  if (
    colors &&
    typeof mode === "string" &&
    Object.hasOwn(SIGN_IN_JERSEYS, mode)
  )
    return { jerseyColors: colors, loginJersey: mode };
}

export function storedJerseys(text?: string | null) {
  if (!text) return;
  try {
    return jerseySettings(JSON.parse(text));
  } catch {
    return;
  }
}

export function fixtureSide(game: {
  kind: string;
  home?: number | null;
}): JerseySide | undefined {
  if (game.kind === "practice" || game.kind === "scrimmage") return;
  return game.home === 1 ? "home" : game.home === 0 ? "away" : undefined;
}
