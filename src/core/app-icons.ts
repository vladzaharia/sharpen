import {
  APP_MARK_ACCENTS,
  APP_SNOW,
  APP_THEME,
  interfaceMarkPath,
  type Product,
} from "./app-names.ts";
import { cleanMark, markPaths } from "./clean-mark.ts";
import { EDITIONS, type Edition, editionNames, isEdition } from "./editions.ts";
import { imageLayers } from "./icon-layers.ts";
import paths from "./mark-paths.json" with { type: "json" };
import { primaryArt } from "./primary-art.ts";
import { mix } from "./team-theme.ts";
import {
  contrast,
  contrastingInk,
  isColor,
  productPalette,
  type TeamPalette,
  type Theme,
} from "./theme.ts";

export const iconPacks = {
  enamel: "Enamel",
  clean: "Clean",
  steel: "Cut Steel",
} as const;
export type IconPack = keyof typeof iconPacks;
export function canChoosePack(choice: Theme) {
  return choice === "app" || choice === "lime";
}
export type IconColors = {
  background: string;
  ink: string;
  accent: string;
  edition?: Edition;
  pack?: IconPack;
};

// Team color puts the label across the tile. The two jersey schemes put
// color on the mark instead, so the same hue never selects the same art.
function teamTile(background: string) {
  const ink = contrastingInk(background) === "#000" ? APP_THEME : APP_SNOW;
  let accent: string = ink;
  for (const amount of [0.4, 0.3, 0.2, 0.1]) {
    const candidate = mix(ink, background, amount);
    if (contrast(candidate, background) >= 3.25) {
      accent = candidate;
      break;
    }
  }
  return { background, ink, accent, pack: "enamel" as const };
}

/** The icon has its own canvas. It stays legible when an independently
 * selected page has the opposite color scheme. */
export function iconColors(
  app: Product,
  choice: Theme,
  team?: TeamPalette,
): IconColors {
  if (isEdition(choice)) return { ...EDITIONS[choice], edition: choice };
  const tokens = productPalette(app, choice, team);
  const pack = canChoosePack(choice) ? "clean" : "enamel";
  if (choice === "team") return teamTile(tokens["--primary"]);
  if (choice === "app")
    return {
      pack,
      background: APP_THEME,
      ink: APP_SNOW,
      accent: APP_MARK_ACCENTS[app].snow,
    };
  return {
    pack,
    background: tokens["--ground"] ?? APP_THEME,
    ink: tokens["--snow"] ?? APP_SNOW,
    accent: tokens["--primary-edge"],
  };
}

/** Inside the app, use the original transparent mark in the theme's ink
 * and accent. A home screen pack or scene never changes this drawing. */
export function interfaceMark(app: Product, theme: Theme, team?: TeamPalette) {
  if (theme === "app" || (theme === "team" && !isColor(team?.color)))
    return interfaceMarkPath(app, "snow");
  const colors = productPalette(app, theme, team);
  return cleanMark(app, colors["--snow"] ?? APP_SNOW, colors["--primary-edge"]);
}

export function iconDrawing(app: Product, colors: IconColors, rounded = true) {
  if (colors.pack && colors.pack !== "clean")
    return imageLayers(
      primaryArt(app, paths[app], colors, colors.pack),
      rounded,
    );
  const drawing = markPaths(app, colors.ink, colors.accent);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 24 24"><rect width="24" height="24" rx="${rounded ? 5 : 0}" fill="${colors.background}"/><g transform="translate(4 4)">${drawing}</g></svg>`;
}

export function iconImage(app: Product, colors?: IconColors) {
  if (colors?.edition)
    return `/app-icons/${app}/editions/${colors.edition}.svg`;
  return colors
    ? `data:image/svg+xml,${encodeURIComponent(iconDrawing(app, colors))}`
    : interfaceMarkPath(app, "snow");
}

export function tabIcon(app: Product, choice: Theme, team?: TeamPalette) {
  return choice === "app"
    ? `/app-icons/${app}/favicon.svg`
    : iconImage(app, iconColors(app, choice, team));
}

// iOS and Android require launcher artwork to be bundled with the app.
// Keep the product, Sharpen and editions exact, and match team colors to the
// closest available accent on a tile with the requested lightness.
const tones = {
  Lime: ["#c9fa3d", "#638000"],
  Teal: ["#12e8ca", "#007962"],
  Cyan: ["#14d6ff", "#00798b"],
  Blue: ["#518eff", "#126aca"],
  Green: ["#24fa94", "#058154"],
  Gold: ["#ffd332", "#a17000"],
  Orange: ["#ff941a", "#bf5000"],
  Red: ["#ff5064", "#ba2234"],
  Rose: ["#ff88b1", "#b02261"],
  Silver: ["#b7c3c9", "#59646a"],
} as const;

const teamIcons = Object.entries(tones).flatMap(([tone, [dark, light]]) => [
  {
    name: `Dark${tone}`,
    background: tone === "Lime" ? APP_THEME : mix("#080f17", dark, 0.1),
    ink: APP_SNOW,
    accent: dark,
    pack: "enamel" as const,
  },
  {
    name: `Light${tone}`,
    background: mix(APP_SNOW, light, 0.05),
    ink: APP_THEME,
    accent: light,
    pack: "enamel" as const,
  },
]);

const labelIcons = Object.entries({
  Lime: tones.Lime[0],
  Teal: tones.Teal[0],
  Cyan: tones.Cyan[0],
  Blue: "#2464df",
  Navy: "#15366b",
  Green: tones.Green[0],
  Forest: "#056748",
  Gold: tones.Gold[0],
  Orange: tones.Orange[0],
  Red: "#f03043",
  Crimson: "#8c1232",
  Rose: tones.Rose[0],
  Silver: "#cbdee4",
  Carbon: "#303843",
}).map(([tone, background]) => ({
  name: `Team${tone}`,
  ...teamTile(background),
}));

export type LauncherIcon = IconColors & { name: string };
function standardIcon(
  app: Product,
  choice: "app" | "lime",
  pack: IconPack,
): LauncherIcon {
  const product = choice === "app";
  const name =
    pack === "enamel"
      ? product
        ? "AppIcon"
        : "DarkLime"
      : `${product ? "App" : "Lime"}${pack === "clean" ? "Clean" : "Steel"}`;
  return { ...iconColors(app, choice), pack, name };
}
export function launcherIcons(app: Product): LauncherIcon[] {
  return [
    standardIcon(app, "app", "enamel"),
    ...(["clean", "steel"] as const).flatMap((pack) => [
      standardIcon(app, "app", pack),
      standardIcon(app, "lime", pack),
    ]),
    ...teamIcons,
    ...labelIcons,
    ...editionNames.map((edition) => ({ ...EDITIONS[edition], edition })),
  ];
}

export function launcherIcon(
  app: Product,
  choice: Theme,
  team?: TeamPalette,
  pack: IconPack = "enamel",
): LauncherIcon {
  if (isEdition(choice)) return { ...EDITIONS[choice], edition: choice };
  if (canChoosePack(choice)) return standardIcon(app, choice, pack);
  const target = iconColors(app, choice, team);
  const candidates = choice === "team" ? labelIcons : teamIcons;
  const distance = (candidate: IconColors) => {
    const squared = (a: string, b: string) =>
      [1, 3, 5].reduce(
        (sum, i) =>
          sum +
          (Number.parseInt(a.slice(i, i + 2), 16) -
            Number.parseInt(b.slice(i, i + 2), 16)) **
            2,
        0,
      );
    if (choice === "team")
      return squared(candidate.background, target.background);
    return (
      squared(candidate.accent, target.accent) +
      squared(candidate.background, target.background) * 2
    );
  };
  return candidates.reduce((a, b) => (distance(a) < distance(b) ? a : b));
}
