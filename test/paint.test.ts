import { describe, expect, it } from "vitest";
import {
  accentColors,
  type Paint,
  paintColors,
  paintProps,
} from "../packages/ui/src/paint";
import { contrast } from "../packages/ui/src/palette";
import slab from "../packages/ui/src/slab.css?raw";
import { paints, type Volume, volumes } from "../packages/ui/src/tokens";
import styles from "../packages/ui/src/tokens.css?raw";
import { themeStyles } from "../scripts/token-styles";
import { APP_DEFAULT_ACCENTS, type Product } from "../src/core/app-names";
import { editionNames } from "../src/core/editions";
import { type Theme, themeVariables } from "../src/core/theme";

type Attributes = Record<string, string>;
type Values = Record<string, string>;

const query = /@media[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g;

// Without the rules of a media query every rule here applies.
const rulesOf = (css: string) =>
  [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].flatMap(
    ([, selectors = "", body = ""], order) => {
      const values: Values = Object.fromEntries(
        [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((match) => [
          match[1],
          match[2],
        ]),
      );
      return selectors.split(",").map((selector) => ({
        parts: selector.trim().split(/\s+/),
        weight: selector.match(/\[|:root/g)?.length ?? 0,
        order,
        values,
      }));
    },
  );
const rules = rulesOf(styles.replace(query, ""));
/** As `rules`, for somebody who asks for more contrast. */
const highContrast = rulesOf(
  styles.replace(query, (block) =>
    block.startsWith("@media (prefers-contrast: more)")
      ? block.slice(block.indexOf("{") + 1, -1)
      : "",
  ),
);

const matches = (part: string, element: Attributes) =>
  (!part.startsWith(":root") || "root" in element) &&
  [...part.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].every(
    ([, name = "", value]) =>
      name in element && (value === undefined || element[name] === value),
  );

/** What the browser computes for the last of nested elements. */
function computed(
  path: { attributes: Attributes; style?: Values }[],
  applied = rules,
) {
  let inherited: Values = {};
  path.forEach(({ attributes, style }, depth) => {
    const own = applied
      .filter(({ parts }) => {
        const [last = "", above] = [...parts].reverse();
        return (
          matches(last, attributes) &&
          (!above ||
            path
              .slice(0, depth)
              .some((element) => matches(above, element.attributes)))
        );
      })
      .sort((a, b) => a.weight - b.weight || a.order - b.order);
    const values: Values = Object.assign(
      {},
      inherited,
      ...own.map((rule) => rule.values),
      style,
    );
    const resolve = (value: string): string => {
      const [, name, fallback] =
        /^var\((--[\w-]+)(?:, (.+))?\)$/.exec(value) ?? [];
      if (!name) return value;
      const next = values[name] ?? fallback;
      if (!next) throw new Error(`${name} is not set`);
      return resolve(next);
    };
    inherited = Object.fromEntries(
      Object.entries(values).map(([name, value]) => [name, resolve(value)]),
    );
  });
  return (name: string) => {
    const value = inherited[`--${name}`] ?? "";
    expect(value, name).toMatch(/^#[0-9a-f]{6}$/);
    return value;
  };
}

const teams = [
  // Near black, near white and the middle, where neither ink has much room.
  ...["#000000", "#000004", "#050505", "#0a0a0a", "#111827", "#1a0000"],
  ...["#ffffff", "#fefefe", "#fafafa", "#f5f5dc", "#fffff0", "#f0f8ff"],
  ...["#6f6f6f", "#737373", "#757575", "#767676", "#777777", "#808080"],
  ...["#7f7f7f", "#8a8a8a", "#999999", "#5f6a72"],
  ...["#ffff00", "#ffd700", "#fcb514", "#e6e600", "#c9b037"],
  ...["#0000ff", "#0038a8", "#00205b", "#123664", "#1e90ff", "#2f55ff"],
  ...["#ff0000", "#c8102e", "#8b0000", "#e4002b", "#ff2400", "#b22222"],
  ...["#7fd6f7"],
];
type Pair = readonly [paint: string, second: string];
// The kits our leagues, films and examples carry.
const kits: Pair[] = [
  ...([
    ["#123664", "#ff941a"],
    ["#143465", "#ef9920"],
    ["#102c58", "#ff941a"],
    ["#74c3e9", "#ce0e2d"],
    ["#ececee", "#1258cf"],
    ["#f7f7ef", "#1281de"],
    ["#fff8e9", "#1281de"],
    ["#ffffff", "#14d6ff"],
    ["#043254", "#e7d7b2"],
    ["#253541", "#ffd841"],
    ["#de324f", "#18b9ee"],
    ["#f6f6ff", "#ce4934"],
    ["#c3e8de", "#00335f"],
    ["#7fd6f7", "#12355f"],
    ["#f3d9a4", "#43120b"],
    ["#ff6a33", "#160600"],
    ["#1ba676", "#00140d"],
  ] as const),
];
const clashes: Pair[] = [
  // Two mid tones, two lights, two darks, the same twice.
  ...([
    ["#777777", "#8a6d3b"],
    ["#2e8b57", "#b5651d"],
    ["#ff0000", "#008000"],
    ["#1e90ff", "#ff2400"],
    ["#ffffff", "#fff8e9"],
    ["#ffff00", "#ffffff"],
    ["#c3e8de", "#f3d9a4"],
    ["#112233", "#332211"],
    ["#ff941a", "#ff941a"],
    ["#777777", "#777777"],
    ["#ffffff", "#ffffff"],
    ["#000000", "#000000"],
  ] as const),
];
const themes: [app: Product, theme: Theme, color?: string][] = [
  ...(Object.keys(APP_DEFAULT_ACCENTS) as Product[]).flatMap((app) =>
    (["app", "team", "team-light", "team-dark"] as const).map(
      (theme): [Product, Theme] => [app, theme],
    ),
  ),
  ...(["lime", ...editionNames] as const).map((theme): [Product, Theme] => [
    "launcher",
    theme,
  ]),
  ...teams.flatMap((color) =>
    (["team", "team-light", "team-dark"] as const).map(
      (theme): [Product, Theme, string] => ["player", theme, color],
    ),
  ),
];
const loudness = Object.keys(volumes) as Volume[];
const names = Object.keys(paints) as (keyof typeof paints)[];

function page([app, theme, color]: (typeof themes)[number], volume: Volume) {
  const team = color
    ? {
        color,
        jerseyColors: {
          home: { primary: color, secondary: "#ffffff" },
          away: { primary: "#ffffff", secondary: color },
        },
      }
    : undefined;
  return {
    attributes: {
      root: "",
      "data-volume": volume,
      "data-theme": theme,
      ...(theme === "team-light" && { "data-scheme": "light" }),
    },
    style: themeVariables(app, theme, team),
  };
}

function readableField(value: (name: string) => string, about: string) {
  const least = (one: string, two: string, minimum: number) =>
    expect(
      contrast(value(one), value(two)),
      `${about}: ${one} ${value(one)} on ${two} ${value(two)}`,
    ).toBeGreaterThanOrEqual(minimum);
  least("ink", "block", 4.5);
  least("dim", "block", 4.5);
  least("on-ink", "on", 4.5);
  least("off-ink", "off", 4.5);
  least("on", "off", 3);
  least("on", "held", 3);
  least("ink", "held", 4.5);
  least("edge", "block", 3);
  least("focus", "block", 3);
}

/** What a control on a field of paint needs. In calm nothing lies on paint. */
function standsOut(value: (name: string) => string, about: string) {
  const least = (one: string, two: string, minimum: number) =>
    expect(
      contrast(value(one), value(two)),
      `${about}: ${one} ${value(one)} against ${two} ${value(two)}`,
    ).toBeGreaterThanOrEqual(minimum);
  // The outermost line of a control, against the field and against the
  // controls that are only a line.
  least("solid-edge", "block", 3);
  least("ink", "block", 4.5);
  least("solid-seam", "solid", 3);
  least("solid-muted", "solid", 4.5);
  // Words in it, and what is pressed in it with black words of its own.
  for (const lit of ["solid-ink", "solid-go", "solid-warning"])
    least(lit, "solid", 7);
}

const painted = (paint: Paint, quiet: boolean) => {
  const { style, ...attributes } = paintProps(paint, quiet);
  return { attributes, style: style as Values | undefined };
};

function readablePaint(
  path: Parameters<typeof computed>[0],
  about: string,
  volume: Volume,
) {
  const value = computed(path);
  readableField(value, about);
  if (volume !== "calm") standsOut(value, about);
}

describe("paint", () => {
  it("has forty difficult team colors", () => {
    expect(new Set(teams).size).toBe(40);
  });

  it.each(loudness)("reads in every theme, %s", (volume) => {
    for (const theme of themes) {
      const root = page(theme, volume);
      const about = `${theme.join(" ")} ${volume}`;
      const ground = computed([root]);
      readableField(ground, about);
      for (const surface of ["ground", "surface", "raised", "waiting"]) {
        const on = ground(surface);
        for (const text of ["snow", "frost", "muted"])
          expect(
            contrast(ground(text), on),
            `${about}: ${text} on ${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        for (const line of ["accent", "line-strong", "success", "warning"])
          expect(
            contrast(ground(line), on),
            `${about}: ${line} on ${surface}`,
          ).toBeGreaterThanOrEqual(3);
      }
      for (const paint of names)
        for (const quiet of [false, true])
          readablePaint(
            [root, painted(paint, quiet)],
            `${about} ${paint}${quiet ? " quiet" : ""}`,
            volume,
          );
    }
  });

  it.each(loudness)("reads in every team's color, %s", (volume) => {
    for (const theme of ["app", "team-light"] as const) {
      const root = page(["player", theme], volume);
      for (const team of teams)
        for (const deep of [false, true])
          for (const quiet of [false, true])
            readablePaint(
              [root, painted({ team, deep }, quiet)],
              `${team} ${deep} ${quiet} ${theme} ${volume}`,
              volume,
            );
    }
  });

  it.each(loudness)("reads in every pair of team colors, %s", (volume) => {
    for (const theme of ["app", "team-light"] as const) {
      const root = page(["player", theme], volume);
      for (const [one, other] of [...kits, ...clashes])
        for (const [team, second] of [
          [one, other],
          [other, one],
        ] as const)
          for (const deep of [false, true])
            for (const quiet of [false, true])
              readablePaint(
                [root, painted({ team, second, deep }, quiet)],
                `${team} ${second} ${deep} ${quiet} ${theme} ${volume}`,
                volume,
              );
    }
  });

  it("keeps the bar in sight all round what is pressed", () => {
    for (const color of teams) {
      const { solidEdge, solidRim } = paintColors(color);
      // The line of snow takes 2 of the 6.
      expect(solidRim).toBe(solidEdge === "#000000" ? "4px" : "6px");
    }
    expect(slab).toContain("--rim: var(--solid-rim);");
    expect(slab).toContain("border: var(--rim) solid var(--slab);");
    expect(slab).toContain("outline: 2px solid var(--slab-edge);");
  });

  it("writes in a team's second color, or a shade that still is one", () => {
    const ink = (paint: string, second: string) =>
      paintColors(paint, second).ink;
    expect(ink("#7fd6f7", "#12355f")).toBe("#12355f");
    expect(ink("#f3d9a4", "#43120b")).toBe("#43120b");
    expect(ink("#123664", "#ff941a")).toBe("#ff941a");
    // Red on light blue is a little too bright, so it turns a darker red.
    const red = ink("#74c3e9", "#ce0e2d");
    expect(red).toMatch(/^#[89a-c][0-9a-f]0[0-9a-f]{3}$/);
    for (const same of ["#ff941a", "#777777", "#ffffff"])
      expect(ink(same, same)).toBe("#000000");
    expect(ink("#000000", "#000000")).toBe("#ffffff");
  });

  it("takes a dark second color as the companion", () => {
    expect(paintColors("#7fd6f7", "#12355f").deep).toBe("#12355f");
    expect(paintColors("#f3d9a4", "#43120b").deep).toBe("#43120b");
    expect(paintColors("#ffffff", "#14d6ff").deep).toBe(
      paintColors("#ffffff").deep,
    );
    const navy = paintProps({
      team: "#7fd6f7",
      second: "#12355f",
      deep: true,
    }).style as Values;
    expect(navy["--paint"]).toBe("#12355f");
    // The approved ink there is #d3f1ff, a tint of the light blue.
    expect(navy["--paint-ink"]).toBe("#d3f1fc");
  });

  it("keeps a snow block apart from a light page", () => {
    for (const volume of ["loud", "working"] as const)
      for (const color of [undefined, ...teams]) {
        const root = page(["player", "team-light", color], volume);
        const edge = computed([root, painted("snow", false)])("edge");
        const ground = computed([root])("ground");
        expect(edge).toBe(computed([root])("line-strong"));
        expect(contrast(edge, ground), color).toBeGreaterThanOrEqual(3);
      }
  });

  it.each(Object.keys(volumes))(
    "strengthens quiet words and lines on a %s page that asks for contrast",
    (volume) => {
      const root = { attributes: { root: "", "data-volume": volume } };
      const value = computed([root], highContrast);
      expect(value("muted")).toBe(value("frost"));
      expect(value("dim")).toBe(value("frost"));
      expect(value("rule")).toBe(value("line-strong"));
      expect(computed([root])("muted")).not.toBe(value("muted"));
    },
  );

  it("turns calm inside a louder page", () => {
    const root = page(["gameday", "app"], "loud");
    const calm = { attributes: { "data-volume": "calm" } };
    const inside = computed([root, painted("snow", false), calm]);
    expect(inside("block")).toBe(volumes.calm.neutrals.ground);
    expect(inside("ink")).toBe(paints.snow.paint);
    const field = computed([root, calm, painted("snow", false)]);
    expect(field("block")).toBe(volumes.calm.neutrals.ground);
    const both = painted("accent", false);
    Object.assign(both.attributes, calm.attributes);
    expect(computed([root, both])("block")).toBe(volumes.calm.neutrals.ground);
  });

  it("fills a light page's field with the club's own color", () => {
    const { attributes, style } = page(["launcher", "team-light"], "loud");
    const value = computed([{ attributes, style }]);
    const field = (color: string) =>
      page(["player", "team-light", color], "loud").style["--theme-paint"];
    expect(style["--theme-paint"]).toBe("#c9fa3d");
    expect(field("#ffd700")).toBe("#ffd700");
    // A line, and the pages that are still old, keep the darker tone.
    for (const line of [value("accent"), style["--theme-primary"] ?? ""])
      expect(contrast(line, value("ground"))).toBeGreaterThanOrEqual(3);
    // Nearly white or grey, the field would be lost on the page.
    for (const color of ["#ffffff", "#f5f5dc", "#c3e8de"]) {
      const { style: pale } = page(["player", "team-light", color], "loud");
      expect(pale["--theme-paint"]).toBe(pale["--theme-primary"]);
      expect(
        contrast(pale["--theme-paint"] ?? "", pale["--theme-ground"] ?? ""),
      ).toBeGreaterThanOrEqual(3);
    }
  });

  it("never changes the field, and gives up an ink that cannot be read", () => {
    for (const color of teams) expect(paintColors(color).paint).toBe(color);
    expect(paintColors("#7fd6f7", "#04182e").ink).toBe("#04182e");
    expect(paintColors("#7fd6f7", "#ffffff").ink).toBe("#000000");
    expect(paintColors("#12355f", "#04182e").ink).toBe("#ffffff");
    expect(() => paintColors("red")).toThrow(TypeError);
  });

  it("gives a dark companion to every team", () => {
    for (const color of teams) {
      const { deep } = paintColors(color);
      expect(contrast(deep, "#ffffff"), color).toBeGreaterThanOrEqual(12.3);
      expect(paintProps({ team: color, deep: true }).style).toMatchObject({
        "--paint": deep,
      });
    }
  });

  it("lights what is on in white on the app's own field", () => {
    for (const color of Object.values(APP_DEFAULT_ACCENTS))
      expect(accentColors(color).onInk).toBe("#ffffff");
    expect(accentColors("#00205b").onInk).toBe("#00205b");
  });

  it("starts a team's page without the color of the app", () => {
    const css = themeStyles();
    for (const theme of ["team", "team-light", "team-dark"]) {
      const start = css.indexOf(`:root[data-theme="${theme}"]`);
      // Only the door still needs the app's own color, under a name of its own.
      const rule = css
        .slice(start, css.indexOf("}", start))
        .replace(/--theme-own: #\w+;/, "");
      expect(rule).toContain("--theme-accent: #");
      for (const color of Object.values(APP_DEFAULT_ACCENTS))
        expect(rule).not.toContain(color);
    }
  });
});

// The header's name lies on the other team's half, light page or dark.
describe("ink over the other team's half", () => {
  it.each(["#0b6b46", "#0a1f44", "#ffd100", "#f2f2f2", "#c8102e"])(
    "reads on %s",
    (team) => {
      const ink = (paintProps({ team }).style as Values)["--paint-ink"] ?? "";
      expect(contrast(ink, team)).toBeGreaterThanOrEqual(4.5);
    },
  );
});
