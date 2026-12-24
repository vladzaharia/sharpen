// Plants a break for each rule of check-one-form.mjs. Run by Node, not Vitest:
// the guard's parser is native and does not load in the Workers runtime.
import assert from "node:assert/strict";
import { test as it } from "node:test";
import { breaks, RULES, verdict } from "./check-one-form.mjs";

const expect = (got, said) => ({
  toEqual: (wanted) => assert.deepEqual(got, wanted, said),
  toHaveLength: (length) => assert.equal(got.length, length, said),
});

const page = "web/apps/office/games.tsx";
const PLANTED = {
  dates: [
    'const f = new Intl.DateTimeFormat("en-US", { month: "short" });',
    "at.toLocaleTimeString()",
    'day.toLocaleString("en-US", { weekday: "short" })',
    'day.toLocaleString(\n  "en-US",\n  { month: "short" })',
    'hour < 12 ? "AM" : "PM"',
    "at.toLocaleString()",
    'at.toLocaleString(undefined, { hour: "numeric" })',
    'at.toLocaleString(LOCALE, { dateStyle: "medium" })',
    "new Date(n).toLocaleString()",
    "const d = new Date(n);\nd.toLocaleString();",
    "game.startsAt.toLocaleString()",
    'const PARTS = { month: "short" } as const;\nat.toLocaleString("en-US", PARTS);',
    "const { DateTimeFormat } = Intl;",
    'const MONTHS = ["Jan", "Feb", "Mar"];',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: planted code
    'const clock = `${hour % 12 || 12}:${String(minute).padStart(2, "0")}`;',
  ],
  layers: [
    'import { Button, Modal } from "../../ui";',
    'import {\n  Button,\n  Sheet as Low,\n} from "../../ui";',
    'import UI, { Sheet } from "../../ui";',
    'import * as UI from "../../ui";\nconst a = <UI.Sheet />;',
    'export { Sheet } from "../../ui";',
    'const a = lazy(() => import("../../ui/sheet"));',
    'const { Modal } = await import("../../ui");',
  ],
  signs: [
    'add("games", "icon:swords", "Games")',
    'import { Swords } from "lucide-react";\nadd("games", <Swords />, "Games")',
    'import { Swords } from "lucide-react";\nconst a = { group: "games", sign: <Swords /> };',
    'import { Swords } from "lucide-react";\nconst a = { group: "games", icon: Swords };',
  ],
  words: [
    "<Button>Save changes</Button>",
    '<Place title="Discipline" />',
    'const kind = "Drop-In";',
    "<p>Drop in</p>",
  ],
  switches: [
    '<>\n<Slab label="Games" views value={a} onChange={(v) => go(v)} />\n<Slab\n  label="Side"\n  onChange={(v) => go(v)}\n  views\n/>\n</>',
    "<>\n<Slab views />\n<Slab disabled={n > 1} views />\n</>",
  ],
  sweaters: [
    'const a = <Sweater number="8" name={firstName(mate.name)} />;',
    'const a = <Sweater name={mate.name.split(" ")[0]} />;',
    "const a = <Sweater name={me && lastName(me.name)} />;",
    "const a = <CardSweater name={me.first} />;",
    'const a = <SweaterNumber name={last} number="8" />;',
    "const a = <Sweater name={name.split(/\\s+/).at(-1)} />;",
  ],
  segmented: [
    'import { Segmented } from "../../team/segmented";',
    'import { Segmented } from "../../team/segmented.tsx";',
  ],
};
const CLEAN = [
  "count.toLocaleString()",
  'const NAMES = ["May", "June"];',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: planted code
  'const left = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;',
  'import { Sheet } from "lucide-react";',
  'import type { Modal } from "../../ui";',
  "const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;",
  'total.toLocaleString("en-US")',
  'import { ConfirmDialog, SheetTitle } from "../../ui";',
  'import { Segmented } from "../../../packages/ui/src";',
  'sign: signFor("games")',
  "// Save changes was the old word.",
  "/* The old words:\n   Save changes, Drop in. */",
  'total.toLocaleString("en-US", { maximumFractionDigits: 1 })',
  'import { type Sheet } from "./types";',
  'import { Users } from "lucide-react";\nconst fact = { icon: Users };',
  '<><Slab views value={a} /><Slab name="answer" /></>',
  "const a = <Sweater number={mate.numeral} name={mate.name} />;",
  'const a = <Sweater name={me?.name} label={name.split(" ")[0]} />;',
  "const a = <Group name={firstName(who.name)} />;",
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

it("lets a listed file wait, and its count only fall", () => {
  const waiting = { dates: { [page]: 1 } };
  expect(verdict([[page, PLANTED.dates[0]]], waiting)).toEqual([]);
  expect(verdict([[page, PLANTED.dates[0]]], {})).toEqual([
    `${page}:1 ${RULES.dates.say}`,
  ]);
  expect(
    verdict([[page, `${PLANTED.dates[0]}\n${PLANTED.dates[1]}`]], waiting),
  ).toHaveLength(2);
  expect(verdict([[page, PLANTED.dates[0]]], { dates: { [page]: 2 } })).toEqual(
    [`${page} is down to 1 on "dates": lower its count`],
  );
  expect(verdict([[page, "done"]], waiting)).toEqual([
    `${page} keeps the rule "dates": take it off WAITING`,
  ]);
});
