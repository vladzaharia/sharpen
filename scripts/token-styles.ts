import {
  accentColors,
  paintColors,
  paintVariables,
} from "../packages/ui/src/paint.ts";
import { palette } from "../packages/ui/src/palette.ts";
import {
  colors,
  dark,
  durations,
  eases,
  fixed,
  fonts,
  frame,
  iceRed,
  mapLand,
  media,
  type NamedPaint,
  type Neutrals,
  paints,
  rink,
  type Sizes,
  type SpringName,
  scrim,
  shadows,
  springFallbacks,
  springs,
  type as text,
  type Volume,
  volumes,
} from "../packages/ui/src/tokens.ts";
import { APP_DEFAULT_ACCENTS } from "../src/core/app-names.ts";
import { editionNames } from "../src/core/editions.ts";
import { startingTeam, themeVariables } from "../src/core/theme.ts";

type Declarations = Record<string, string>;

const names = <T extends object>(value: T) =>
  Object.keys(value) as (keyof T & string)[];
const rem = (pixels: number) => `${pixels / 16}rem`;
const px = (pixels: number) => `${pixels}px`;
const round = (value: number, places: number) =>
  Number(value.toFixed(places)).toString();
const degrees = (value: number) => (value ? `-${value}deg` : "0deg");
/** How far an edge climbs for each pixel of width. */
export const climb = (value: number) =>
  round(Math.tan((value * Math.PI) / 180), 4);
const bezier = (curve: readonly number[]) =>
  `cubic-bezier(${curve.join(", ")})`;

/** Every size a page gives an icon. */
const iconSizes = Array.from({ length: 17 }, (_, step) => step + 12);

const STEPS = 24;
/** At rest within half a percent of the way, where a step can no longer be seen. */
const REST = 0.005;
/** An underdamped spring from 0 to 1, sampled evenly until it rests. */
export function sampleSpring(name: SpringName) {
  const { mass, stiffness, damping } = springs[name];
  const decay = damping / (2 * mass);
  const turn = Math.sqrt(stiffness / mass - decay ** 2);
  const seconds = -Math.log(REST) / decay;
  const stops = Array.from({ length: STEPS + 1 }, (_, step) => {
    if (step === STEPS) return 1;
    const at = (seconds * step) / STEPS;
    return (
      1 -
      Math.exp(-decay * at) *
        (Math.cos(turn * at) + (decay / turn) * Math.sin(turn * at))
    );
  });
  return { milliseconds: seconds * 1000, stops };
}

const themed = (name: string, value: string) =>
  `var(--theme-${name}, ${value})`;

function sizes({ control, thumb, band, body }: Partial<Sizes>): Declarations {
  return {
    ...(control && { "--control-height": px(control) }),
    ...(thumb && { "--thumb": px(thumb) }),
    ...(band && { "--band": px(band) }),
    ...(body && { "--t-body": rem(body) }),
  };
}

const spring = (value: (name: SpringName) => string): Declarations =>
  Object.fromEntries(
    names(springs).map((name) => [`--spring-${name}`, value(name)]),
  );

/** Off the paint, the page itself is the field. Written again in each volume:
 * a property made of others resolves where it is declared. */
const page: Declarations = {
  "--block": "var(--ground)",
  "--ink": "var(--snow)",
  "--dim": "var(--muted)",
  "--on": "var(--accent)",
  "--on-ink": "var(--on-accent)",
  "--off": "var(--steel)",
  "--off-ink": "var(--snow)",
  "--held": "var(--accent-tint)",
  "--edge": "var(--accent)",
  "--focus": "var(--ink)",
  "--solid": "var(--raised)",
  "--solid-ink": "var(--snow)",
  "--solid-muted": "var(--muted)",
  "--solid-go": "var(--go)",
  "--solid-warning": "var(--warning)",
  "--solid-danger": "var(--danger)",
  "--solid-edge": "var(--line-strong)",
  "--solid-rim": "4px",
  "--solid-seam": "var(--block)",
};

/** The body of a control on paint, and what is written in it. The paint is the
 * same on a light page, so these are too. */
const solid: Declarations = {
  "--solid": paints.black.paint,
  "--solid-ink": colors.snow,
  "--solid-muted": colors.muted,
  "--solid-go": colors.go,
  "--solid-warning": colors.warning,
  "--solid-danger": colors.danger,
};

/** A chip on paint. The ground's ink says how light the field is, a theme's
 * and a team's too. Light ink: a black body, the chosen one filled with snow.
 * Dark ink: open and outlined, the chosen one filled with the ink. */
const lightInk = "clamp(0, (l - 0.6) * 1000, 1)";
const darkInk = "clamp(0, (0.6 - l) * 1000, 1)";
const chips: Declarations = {
  "--chip-open": `oklch(from var(--ink) 0 0 0 / ${lightInk})`,
  "--chip-ring": `oklch(\n    from var(--solid-edge) l c h /\n    ${lightInk}\n  )`,
  "--chip-line": `oklch(from var(--ink) l c h / ${darkInk})`,
  "--chip-picked-ink":
    "oklch(\n    from var(--ink) clamp(0, (0.6 - l) * 1000, 0.975) 0 0\n  )",
};

function volumeTokens(volume: Volume): Declarations {
  const tokens = volumes[volume];
  return {
    "--cut": degrees(tokens.cut),
    "--tan": climb(tokens.cut),
    "--slope": degrees(tokens.line),
    "--climb": climb(tokens.line),
    "--slant": degrees(tokens.slant),
    "--lip": String(tokens.lip),
    "--gap": px(tokens.gap),
    "--radius": px(tokens.radius),
    ...sizes(tokens),
    "--t-lead": rem(tokens.lead),
    "--t-small": rem(tokens.small),
    ...Object.fromEntries(
      (names(tokens.neutrals) as (keyof Neutrals)[]).map((name) => [
        `--${name}`,
        themed(name, tokens.neutrals[name]),
      ]),
    ),
    ...(volume === "calm" && spring(() => "var(--ease)")),
    ...page,
  };
}

const rule = (selectors: string | string[], body: Declarations) =>
  `${[selectors].flat().join(",\n")} {\n${Object.entries(body)
    .map(([name, value]) => `  ${name}: ${value};\n`)
    .join("")}}\n`;
const indent = (css: string) => css.replaceAll(/^(?=.)/gm, "  ");
const block = (prelude: string, ...parts: string[]) =>
  `${prelude} {\n${indent(parts.join(""))}}\n`;
const written = "/* Written by scripts/build-tokens.mjs. */\n";

const root = ":root";
const volumeSelector: Record<Volume, string[]> = {
  loud: [root, '[data-volume="loud"]'],
  working: ['[data-volume="working"]'],
  calm: ['[data-volume="calm"]'],
};
const everywhere = Object.values(volumeSelector).flat();
const still = "@media (prefers-reduced-motion: reduce)";

function volumeRules(volume: Volume) {
  const { side, precise } = volumes[volume];
  const at = volumeSelector[volume];
  return [
    rule(at, volumeTokens(volume)),
    side && block(`@media ${media.side}`, rule(at, sizes(side))),
    precise &&
      block(
        `@media ${media.three} and (pointer: fine)`,
        rule(at, sizes(precise)),
      ),
  ]
    .filter((part) => part !== undefined)
    .join("");
}

/** In calm a paint is only a sign on the page, so its line is a tone of the
 * page. Those follow a theme, light ones too. */
const signs: Record<NamedPaint, string> = {
  accent: "var(--accent)",
  snow: "var(--snow)",
  steel: "var(--line-strong)",
  black: "var(--line-strong)",
  trouble: "var(--danger)",
  warning: "var(--warning)",
  danger: "var(--danger)",
};

const resolved = (from: Declarations): Declarations => {
  const { "--paint": block, "--paint-edge": _, ...rest } = from;
  return {
    "--block": block ?? "",
    ...Object.fromEntries(
      Object.entries(rest).map(([name, value]) => [
        name.replace("--paint-", "--"),
        value,
      ]),
    ),
  };
};
/** What a component reads on this field, with the paint left to the edge. */
const lit = (field: string): Declarations => ({
  ...resolved(paintVariables(paintColors(field, colors.snow))),
  "--edge": "var(--paint-edge)",
});

function paintRules() {
  const field = paintVariables(paintColors(paints.steel.paint));
  const named = names(paints).map((name) => {
    const { paint, ink } = paints[name];
    const values = paintVariables(
      (name === "accent" ? accentColors : paintColors)(paint, ink),
    );
    return rule(`[data-paint="${name}"]`, {
      ...(name === "accent"
        ? Object.fromEntries(
            Object.entries(values).map(([key, value]) => [
              key,
              themed(key.slice(2), value),
            ]),
          )
        : values),
      "--paint-sign": signs[name],
      ...(name === "trouble" && lit(dark.trouble)),
    });
  });
  return [
    rule("[data-paint]", {
      ...resolved(
        Object.fromEntries(names(field).map((name) => [name, `var(${name})`])),
      ),
      ...solid,
      ...chips,
      "--edge": "var(--paint-ink)",
      "--paint-sign": "var(--paint-edge)",
    }),
    ...named,
    // A wait is painted before the style sheet of the page that comes is here.
    rule(
      '[data-paint="teal"]',
      paintVariables(paintColors("#12e8ca", "#000000")),
    ),
    rule(
      '[data-scheme="light"] [data-paint="teal"]',
      paintVariables(paintColors("#00685b", "#ffffff")),
    ),
    // The bench: red to be found from the ice, stronger than a page.
    rule(
      '[data-paint="danger"][data-loud]',
      paintVariables(paintColors("#ff5064", paints.danger.ink)),
    ),
    rule('[data-scheme="light"] [data-paint="team"]', {
      "--paint-sign": "var(--line-strong)",
    }),
    // On a light page a block of snow is told from the ground by its edge.
    rule('[data-scheme="light"] [data-paint="snow"]', {
      "--edge": "var(--line-strong)",
    }),
    rule("[data-paint][data-quiet]", lit(dark.quiet)),
    rule(
      ['[data-volume="calm"] [data-paint]', '[data-paint][data-volume="calm"]'],
      { ...page, "--edge": "var(--paint-sign)" },
    ),
  ];
}

/** What stays black when a theme turns the page light: a bar, what lies on a picture. */
const night = "[data-night]";
const nightRule = () =>
  rule(night, {
    // What is made of the page's tones is made again from these.
    ...page,
    ...Object.fromEntries(
      Object.entries({ ...colors, ...volumes.loud.neutrals }).map(
        ([name, value]) => [`--${name}`, value],
      ),
    ),
    "--accent": themed("paint", paints.accent.paint),
    "--focus": "var(--ink)",
  });
/** In a calm app the menu lies on the page's own dark ground. */
const calmNightRule = () =>
  rule(
    `[data-volume="calm"] ${night}`,
    Object.fromEntries(
      (["ground", "surface", "raised"] as const).map((name) => [
        `--${name}`,
        volumes.calm.neutrals[name],
      ]),
    ),
  );

export function tokenStyles() {
  const { base, side, three, clear } = frame;
  const accent = accentColors(paints.accent.paint, paints.accent.ink);
  const layout = ({
    pad,
    head,
    nav,
  }: {
    pad: number;
    head?: number;
    nav?: number;
  }): Declarations => ({
    "--pad": px(pad),
    ...(head !== undefined && { "--head": px(head) }),
    ...(nav !== undefined && { "--nav": px(nav) }),
  });
  return `${written}${block(
    "@layer tokens",
    [
      rule(root, {
        "color-scheme": "dark",
        ...Object.fromEntries(
          names(colors).map((name) => [
            `--${name}`,
            themed(name, colors[name]),
          ]),
        ),
        "--scrim": scrim,
        "--ice-red": iceRed,
        "--map-land": mapLand,
        ...Object.fromEntries(
          Object.entries(fixed).map(([name, color]) => [`--${name}`, color]),
        ),
        ...Object.fromEntries(
          Object.entries(rink).map(([name, color]) => [
            `--rink-${name}`,
            color,
          ]),
        ),
        "--shadow-overlay": shadows.overlay,
        "--shadow-sheet": shadows.sheet,
        "--heading": fonts.heading,
        "--body": fonts.body,
        "--accent": themed("accent", accent.edge),
        "--on-accent": themed("on-accent", accent.ink),
        "--accent-tint": themed(
          "accent-tint",
          palette(accent.paint)["--selected"],
        ),
        "--t-title": rem(text.title),
        // Large text. Words to read grow whole, in rem. Display type grows as far as its place
        // lets it: calc(2 * var(--display-rem)) is 2rem with a ceiling of its container's width.
        // An icon beside a word grows with it to one and a half times: calc(22 * var(--icon)).
        // A row of words turns into two under @container (max-width: 15rem): no phone gets there
        // at the usual size, every phone at twice of it.
        "--display-rem": "min(1rem, max(16px, 5.5cqi))",
        "--icon": "calc(min(1rem, 24px) / 16)",
        ...layout(base),
        "--pad-r": "var(--pad)",
        "--stuck": "0px",
        // What opens beside a page, without its lean.
        "--aside-width": "clamp(400px, 31vw, 560px)",
        "--safe-top": "env(safe-area-inset-top, 0px)",
        "--safe-bottom": "env(safe-area-inset-bottom, 0px)",
        ...Object.fromEntries(
          names(eases).map((name) => [`--${name}`, bezier(eases[name])]),
        ),
        ...spring((name) => bezier(springFallbacks[name])),
        ...Object.fromEntries(
          names(durations).map((name) => [
            `--time-${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`,
            `${durations[name]}ms`,
          ]),
        ),
      }),
      // The icons no sheet has sized: each at the size its page asked for.
      ...iconSizes.map((size) =>
        rule(`:where(svg.lucide[width="${size}"])`, {
          "inline-size": `calc(${size} * var(--icon))`,
          "block-size": `calc(${size} * var(--icon))`,
        }),
      ),
      // A custom property keeps whatever it is given, so an unknown
      // function cannot fall back to the curve declared before it.
      block(
        "@supports (animation-timing-function: linear(0, 1))",
        rule(
          root,
          spring(
            (name) =>
              `linear(\n    ${sampleSpring(name)
                .stops.map((stop) => round(stop, 3))
                .join(",\n    ")}\n  )`,
          ),
        ),
      ),
      block(`@media ${media.side}`, rule(root, layout(side))),
      block(
        `@media ${media.three}`,
        rule(root, {
          ...layout(three),
          "--lean": "calc(100dvh * var(--tan))",
          "--pad-r": `calc(var(--lean) + ${px(clear)})`,
        }),
        rule(':root[data-volume="calm"]', { "--pad-r": "var(--pad)" }),
      ),
      volumeRules("loud"),
      volumeRules("working"),
      volumeRules("calm"),
      // A calm page's one field that keeps the cut.
      rule("[data-angled]", {
        "--cut": degrees(volumes.loud.cut),
        "--tan": climb(volumes.loud.cut),
      }),
      nightRule(),
      calmNightRule(),
      // A team's paint is a fill. As words on the black of the navigation it is lifted until it reads.
      block(
        "@supports (color: oklch(from red l c h))",
        rule(night, {
          "--accent": `oklch(from ${themed("paint", paints.accent.paint)} max(l, 0.74) c h)`,
          "--on-accent": "#000000",
        }),
      ),
      block(
        still,
        rule(
          everywhere,
          spring(() => "linear"),
        ),
      ),
      block(
        "@media (prefers-contrast: more)",
        rule([...everywhere, night], {
          "--muted": "var(--frost)",
          "--dim": "var(--muted)",
          "--rule": "var(--line-strong)",
        }),
      ),
      block(
        "@media (forced-colors: active)",
        rule([...everywhere, night], {
          "--accent": "LinkText",
          "--accent-tint": "Canvas",
          "--focus": "Highlight",
        }),
      ),
      ...paintRules(),
    ].join("\n"),
  )}`;
}

export function themeStyles() {
  const apps = names(APP_DEFAULT_ACCENTS);
  return `${written}${block(
    "@layer tokens",
    block(
      "@media screen and (forced-colors: none)",
      [
        ...apps.map((app) =>
          rule(`:root[data-app="${app}"]`, themeVariables(app, "app")),
        ),
        ...(["lime", ...editionNames] as const).map((choice) =>
          rule(
            `:root[data-theme="${choice}"]`,
            themeVariables("launcher", choice),
          ),
        ),
        ...(["team", "team-light", "team-dark"] as const).map((choice) =>
          rule(`:root[data-theme="${choice}"]`, {
            ...(choice === "team-light" && { "color-scheme": "light" }),
            ...themeVariables("launcher", choice, startingTeam(choice)),
          }),
        ),
      ].join("\n"),
    ),
  )}`;
}
