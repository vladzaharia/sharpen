import { expect, it } from "vitest";
import { breaks, RULES, verdict } from "../scripts/check-one-form.mjs";

const page = "web/apps/office/games.tsx";
const PLANTED = {
  dates: [
    'const f = new Intl.DateTimeFormat("en-US", { month: "short" });',
    "at.toLocaleTimeString()",
    'day.toLocaleString("en-US", { weekday: "short" })',
    'day.toLocaleString(\n  "en-US",\n  { month: "short" })',
    'hour < 12 ? "AM" : "PM"',
  ],
  layers: [
    'import { Button, Modal } from "../../ui";',
    'import {\n  Button,\n  Sheet as Low,\n} from "../../ui";',
  ],
  signs: ['add("games", "icon:swords", "Games")'],
  words: [
    "<Button>Save changes</Button>",
    '<Place title="Discipline" />',
    'const kind = "Drop-In";',
  ],
  switches: [
    '<Slab label="Games" views value={a} onChange={(v) => go(v)} />\n<Slab\n  label="Side"\n  onChange={(v) => go(v)}\n  views\n/>',
  ],
  segmented: ['import { Segmented } from "../../team/segmented";'],
};
const CLEAN = [
  "const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;",
  'total.toLocaleString("en-US")',
  'import { ConfirmDialog, SheetTitle } from "../../ui";',
  'import { Segmented } from "../../../packages/ui/src";',
  'sign: signFor("games")',
  "// Save changes was the old word.",
  '<Slab views value={a} /><Slab name="answer" />',
];

it("catches every way out of the one form", () => {
  expect(Object.keys(PLANTED)).toEqual(Object.keys(RULES));
  for (const [rule, lines] of Object.entries(PLANTED))
    for (const text of lines)
      expect(
        breaks(page, text).map((one) => one.rule),
        text,
      ).toEqual([rule]);
  for (const text of CLEAN) expect(breaks(page, text), text).toEqual([]);
});

it("lets the shared file itself write a date", () => {
  expect(breaks("src/core/game-clock.ts", PLANTED.dates[0])).toEqual([]);
});

it("lets a listed file wait, and asks for it to be struck off once it is done", () => {
  const waiting = { dates: [page] };
  expect(verdict([[page, PLANTED.dates[0]]], waiting)).toEqual([]);
  expect(verdict([[page, PLANTED.dates[0]]], {})).toEqual([
    `${page}:1 ${RULES.dates.say}`,
  ]);
  expect(verdict([[page, "done"]], waiting)).toEqual([
    `${page} keeps the rule "dates": take it off WAITING`,
  ]);
});
