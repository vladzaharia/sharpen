import { expect, it } from "vitest";
import { place, styleProblems } from "../scripts/style-rules";

const part = "packages/ui/src/block.css";
const problems = (body: string, path = part) =>
  styleProblems(path, `@layer ${place(path).layer} { ${body} }`);

it.each([
  ["packages/ui/src/block.css", "parts", ".ui-block"],
  ["web/shell/bar.css", "shell", ".shell-bar"],
  ["web/apps/player/next.css", "screens", ".stride-next"],
  ["web/apps/gameday/lineup.css", "screens", ".rally-lineup"],
  ["web/apps/sharpening/bench.css", "screens", ".grind-bench"],
  ["web/apps/hone/film/reel.css", "screens", ".hone-reel"],
  ["web/setup/names.css", "screens", ".setup-names"],
])("%s writes in %s with %s", (path, layer, root) => {
  expect(place(path)).toEqual({ layer, root });
  expect(problems(`${root}__body { color: var(--ink); }`, path)).toEqual([]);
});

it.each([
  [
    "a selector of another file",
    ".ui-block--wide > .ui-block__body:hover { gap: 1px; }",
    ".sheet .ui-block { gap: 1px; }",
    "does not begin with .ui-block",
  ],
  [
    "a root class that only starts the same",
    ".ui-block[data-open] { gap: 1px; }",
    ".ui-blocks { gap: 1px; }",
    "does not begin with .ui-block",
  ],
  [
    "a nested rule that leaves the root class",
    ".ui-block { & > p { gap: 1px; } }",
    ".ui-block { .sheet & { gap: 1px; } }",
    "does not begin with .ui-block",
  ],
  [
    "!important",
    ".ui-block { gap: 1px; }",
    ".ui-block { gap: 1px !important; }",
    "!important",
  ],
  [
    "a hex colour",
    ".ui-block { color: var(--ink); }",
    ".ui-block { color: #fff; }",
    "#fff is a colour of its own",
  ],
  [
    "a colour function",
    ".ui-block { background: transparent; }",
    ".ui-block { background: rgb(0 0 0 / 50%); }",
    "rgb( is a colour of its own",
  ],
  [
    "a named colour",
    ".ui-block { border: 1px solid var(--snow); }",
    ".ui-block { border: 1px solid snow; }",
    "snow is a colour of its own",
  ],
  [
    "a mixed colour",
    ".ui-block { color: var(--dim); }",
    ".ui-block { color: color-mix(in srgb, var(--ink), transparent); }",
    "color from color-mix()",
  ],
  [
    "a colour that depends on :has()",
    ".ui-block:has(img) { gap: 1px; }",
    ".ui-block:has(img) { background: var(--on); }",
    "background from color-mix(), :has()",
  ],
  [
    "a container unit in a colour",
    ".ui-block { padding: 2cqi; }",
    ".ui-block { background: linear-gradient(var(--on) 2cqi, var(--off)); }",
    "a container unit",
  ],
  [
    "an angle",
    ".ui-block { rotate: var(--cut); }",
    ".ui-block { rotate: -5deg; }",
    "-5deg is an angle",
  ],
  [
    "the slope as a number",
    ".ui-block { height: calc(100% * var(--tan)); }",
    ".ui-block { height: calc(100% * 0.0875); }",
    "is an angle",
  ],
  [
    "a transition of everything",
    ".ui-block { transition: opacity var(--time-fade), scale 1s; }",
    ".ui-block { transition: all 1s; }",
    "a transition of all",
  ],
  [
    "a transition without a property",
    ".ui-block { transition: none; }",
    ".ui-block { transition: var(--time-fade) ease; }",
    "a transition of all",
  ],
  [
    "a transition that lays out again",
    ".ui-block { transition-property: translate, clip-path; }",
    ".ui-block { transition-property: translate, height; }",
    "a transition of height",
  ],
  [
    "an animation that lays out again",
    "@keyframes ui-block { to { translate: 0 1px; } }",
    "@keyframes ui-block { to { top: 1px; } }",
    "an animation of top",
  ],
])("refuses %s", (_, good, bad, text) => {
  expect(problems(good)).toEqual([]);
  const found = problems(bad);
  expect(found).toHaveLength(1);
  expect(found[0]).toContain(text);
});

it("refuses a rule outside a layer", () => {
  expect(styleProblems(part, ".ui-block { gap: 1px; }")).toEqual([
    `${part}:1 .ui-block is outside a layer`,
  ]);
});

it("refuses the layer of another folder", () => {
  expect(
    styleProblems(part, "@layer shell { .ui-block { gap: 1px; } }"),
  ).toEqual([`${part}:1 layer shell; files here write in parts`]);
});

it("leaves files of old pages alone", () => {
  expect(
    styleProblems(
      "web/apps/player/css/games.css",
      "@layer features { .home { color: red !important; } }",
    ),
  ).toEqual([]);
});
