import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, it } from "vitest";
import { holidayArt } from "../scripts/holiday-art";
import {
  canChoosePack,
  type IconPack,
  iconColors,
  iconImage,
  iconPacks,
  interfaceMark,
  launcherIcon,
  launcherIcons,
} from "../src/core/app-icons";
import {
  APP_MARK_ACCENTS,
  APP_SNOW,
  interfaceMarkPath,
  type Product,
} from "../src/core/app-names";
import {
  availableEditions,
  EDITIONS,
  editionAvailable,
  editionNames,
  newEdition,
  nextUnlock,
  unlockAt,
} from "../src/core/editions";
import { nextFirstDay } from "../src/core/holidays";
import paths from "../src/core/mark-paths.json";
import { chooseJersey, sweaterFor } from "../src/core/sweater";
import { teamTheme } from "../src/core/team-theme";
import {
  contrast,
  isTheme,
  productPalette,
  readTheme,
  standardThemes,
} from "../src/core/theme";
import { DEFAULT_TIMEZONE } from "../src/zones";

const colors = {
  home: { primary: "#102c58", secondary: "#ff941a" },
  away: { primary: "#fff8e9", secondary: "#1281de" },
};
const club = { color: "#ff941a", jerseyColors: colors };
const products = Object.keys(APP_MARK_ACCENTS) as Product[];

describe("team themes", () => {
  it("can draw from either jersey, with no special treatment for the first swatch", () => {
    const order = {
      home: colors.away,
      away: { primary: colors.home.secondary, secondary: colors.home.primary },
    };
    for (const scheme of ["dark", "light"] as const) {
      const tokens = teamTheme(colors, scheme);
      expect(teamTheme(order, scheme)).toEqual(tokens);
      for (const kit of ["home", "away"] as const)
        for (const part of ["primary", "secondary"] as const) {
          const edited = structuredClone(colors);
          edited[kit][part] = "#31ef85";
          expect(teamTheme(edited, scheme)).not.toEqual(tokens);
        }
    }
    expect(teamTheme(colors, "dark")["--primary"]).toBe("#ff941a");
    expect(chooseJersey({ ...club, expectedSide: "home" }, 0.9)).toEqual(
      colors.home,
    );
    expect(chooseJersey({ ...club, expectedSide: "away" }, 0.1)).toEqual(
      colors.away,
    );
    expect(chooseJersey(club, 0.1)).toEqual(colors.home);
    expect(chooseJersey(club, 0.9)).toEqual(colors.away);
  });
  it("keeps text, dividers and active controls legible on light, dark and low-chroma kits", () => {
    for (const shade of [
      "#ffffff",
      "#020202",
      "#777777",
      "#fcfe00",
      "#001aff",
      "#008737",
      null,
    ]) {
      const kit = shade ? { primary: shade, secondary: shade } : null;
      for (const mode of ["light", "dark"] as const) {
        const palette = teamTheme(
          kit ? { home: kit, away: kit } : colors,
          mode,
        );
        const ink = palette["--primary-ink"] === "#fff" ? "#ffffff" : "#000000";
        for (const fill of [palette["--primary"], palette["--primary-hover"]])
          expect(contrast(fill, ink)).toBeGreaterThanOrEqual(4.5);
        for (const key of [
          "--ground",
          "--surface",
          "--raised",
          "--selected",
          "--selected-hover",
          "--segment-active",
          "--steel",
        ] as const) {
          for (const text of [
            "--snow",
            "--frost",
            "--muted",
            "--accent",
            "--warning",
            "--danger",
            "--completed",
          ] as const)
            expect(
              contrast(palette[text], palette[key]),
              `${text} ${key}`,
            ).toBeGreaterThanOrEqual(4.5);
          for (const edge of ["--primary-edge", "--line-strong"] as const)
            expect(
              contrast(palette[edge], palette[key]),
            ).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });
});
describe("icon packs and editions", () => {
  it("uses readable jersey trim for a Clean crest on either fabric", () => {
    for (const jersey of [
      colors.home,
      colors.away,
      { primary: "#777777", secondary: "#787878" },
      { primary: "#121212", secondary: "#121212" },
      { primary: "#ffffff", secondary: "#fefefe" },
    ]) {
      const art = sweaterFor({ app: "player", jersey });
      if (art.side !== "front") throw new Error("Expected a crest");
      const drawing = decodeURIComponent(art.mark);
      const inks = drawing.match(/#[a-f0-9]{6}/g) ?? [];
      expect(inks).toHaveLength(paths.player.length);
      expect(drawing).not.toMatch(/<rect|<image|<clipPath|<g /);
      for (const ink of inks)
        expect(contrast(ink, jersey.primary)).toBeGreaterThanOrEqual(3);
      if (contrast(jersey.secondary, jersey.primary) >= 3.1)
        expect(inks).toContain(jersey.secondary);
    }
  });
  it("keeps every in-app mark transparent and recolors only the original paths", () => {
    for (const app of products) {
      const original = interfaceMarkPath(app, "snow");
      expect(interfaceMark(app, "app", club)).toBe(original);
      expect(interfaceMark(app, "team")).toBe(original);
      for (const theme of [...standardThemes, ...editionNames]) {
        if (theme === "app") continue;
        const colors = productPalette(app, theme, club);
        const drawing = decodeURIComponent(interfaceMark(app, theme, club));
        expect(drawing).toContain('viewBox="0 0 16 16"');
        expect(drawing).not.toMatch(/<rect|<image|<clipPath|<g |editions\//);
        expect(
          [...drawing.matchAll(/<path fill="([^"]+)" [^>]* d="([^"]+)"/g)].map(
            ([, fill, d]) => [fill, d],
          ),
        ).toEqual(
          paths[app].map(({ accent, d }) => [
            accent ? colors["--primary-edge"] : (colors["--snow"] ?? APP_SNOW),
            d,
          ]),
        );
      }
    }
  });
  it("keeps web originals, defaults both phones to Enamel and only offers team colors in Enamel", () => {
    for (const app of ["player", "gameday"] as const) {
      const catalog = launcherIcons(app);
      const names = catalog.map((i) => i.name);
      expect(new Set(names).size).toBe(names.length);
      expect(iconImage(app)).toBe(interfaceMarkPath(app, "snow"));
      expect(iconColors(app, "app").pack).toBe("clean");
      expect(launcherIcon(app, "app")).toMatchObject({
        name: "AppIcon",
        pack: "enamel",
      });
      for (const pack of Object.keys(iconPacks) as IconPack[]) {
        for (const choice of ["app", "lime"] as const) {
          expect(canChoosePack(choice)).toBe(true);
          const icon = launcherIcon(app, choice, club, pack);
          expect(icon.pack).toBe(pack);
          expect(catalog).toContainEqual(icon);
        }
        for (const choice of ["team", "team-light", "team-dark"] as const) {
          expect(canChoosePack(choice)).toBe(false);
          const icon = launcherIcon(app, choice, club, pack);
          expect(icon).toEqual(launcherIcon(app, choice, club));
          expect(icon.pack).toBe("enamel");
          expect(iconColors(app, choice, club).pack).toBe("enamel");
          expect(catalog).toContainEqual(icon);
        }
        for (const id of editionNames)
          expect(catalog).toContainEqual(launcherIcon(app, id, club, pack));
      }
      expect(launcherIcon(app, "team", club, "steel").name).toBe("TeamOrange");
      for (const color of [
        club.color,
        "#101214",
        "#7a7a7a",
        "#ffffff",
        "#15366b",
        "#12e8ca",
        null,
      ]) {
        const team = { ...club, color };
        const labels = ["team", "team-light", "team-dark"] as const;
        const marks = labels.map(
          (value) => launcherIcon(app, value, team).name,
        );
        expect(new Set(marks).size).toBe(3);
        expect(marks[0]).toMatch(/^Team/);
        expect(marks[1]).toMatch(/^Light/);
        expect(marks[2]).toMatch(/^Dark/);
        const tile = iconColors(app, "team", team);
        if (color) expect(tile.background).toBe(color);
        expect(contrast(tile.background, tile.ink)).toBeGreaterThan(3);
        expect(contrast(tile.background, tile.accent)).toBeGreaterThan(3);
      }
      expect(readTheme("sharpen_icon=pride; sharpen_theme=lime", "icon")).toBe(
        "pride",
      );
      expect(readTheme("sharpen_icon=pride; sharpen_theme=lime")).toBe("lime");
    }
  });
  it("opens at Pacific midnight two weeks early, or by the first day it is worn, and never expires", () => {
    expect(availableEditions(0)).toEqual(["pride"]);
    expect(newEdition(null, 0)).toBeUndefined();
    // A day before the first one, so that no zone east of here wears it locked.
    expect(unlockAt("patrick")).toBe(Date.parse("2027-03-02T08:00:00Z"));
    expect(unlockAt("canada")).toBe(Date.parse("2027-06-17T07:00:00Z"));
    for (const id of editionNames) {
      const day = EDITIONS[id].date;
      if (!day) continue;
      const at = unlockAt(id);
      const first =
        Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(
          DEFAULT_TIMEZONE,
        );
      expect(first.toPlainTime().toString()).toBe("00:00:00");
      // Never later than two weeks ahead, and before the day it is worn.
      const early = Temporal.PlainDate.from(day).subtract({ days: 14 });
      const window = nextFirstDay(
        id,
        Temporal.PlainDate.from(day).subtract({ days: 60 }),
      )?.subtract({ days: 1 });
      expect(first.toPlainDate().toString()).toBe(
        (window && Temporal.PlainDate.compare(window, early) < 0
          ? window
          : early
        ).toString(),
      );
      expect(nextUnlock(at - 1)).toBe(at);
      expect(isTheme(id, at - 1)).toBe(false);
      expect(editionAvailable(id, at)).toBe(true);
      expect(isTheme(id, at)).toBe(true);
      expect(newEdition(at - 1, at)).toBe(id);
      expect(newEdition(null, at)).toBe(id);
      expect(newEdition(at, at)).toBeUndefined();
    }
    const later = Date.UTC(2040, 0, 1);
    expect(availableEditions(later)).toEqual(editionNames);
    expect(nextUnlock(later)).toBeUndefined();
    expect(newEdition(0, later)).toBeUndefined();
  });
  it("draws a distinct foreground over a scene for every product and every edition", () => {
    const seen = new Set<string>();
    for (const id of editionNames)
      for (const app of products) {
        const scene = holidayArt(app, id, paths[app]);
        expect(scene.background).toBe(EDITIONS[id].background);
        expect(scene.stage).toBeGreaterThan(0);
        expect(scene.stage).toBeLessThan(scene.layers.length);
        expect(iconImage(app, iconColors(app, id))).toBe(
          `/app-icons/${app}/editions/${id}.svg`,
        );
        const svg = JSON.stringify(scene.layers);
        expect(svg).not.toMatch(/NaN|Infinity|undefined|[<>]/);
        expect(seen.has(svg)).toBe(false);
        seen.add(svg);
      }
  });
});
