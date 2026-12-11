// Captain shots for rules, eligibility, the waitlist and notes with timing.
import { people } from "./cast.mjs";
import {
  capture,
  guildId,
  origin,
  pinned,
  pinnedMs,
  sizes,
} from "./common.mjs";
import { shared } from "./gameday.mjs";
import { rulebooks, topics, viewEntries } from "./rules-book.mjs";

const viewer = { discordId: "d1", personId: "p1" };
const entry = (group, key, topic, title, body, over = {}) => ({
  rule_set_id: group === "league" ? "set1" : "set2",
  key,
  topic,
  title,
  body,
  citation: group === "league" ? "Guidelines, p.4" : "401(b), p.83",
  page: 4,
  league_decides: 0,
  overrides: null,
  sort: 1,
  seed_title: title,
  seed_body: body,
  version: 1,
  group,
  provider: group === "league" ? "khl" : null,
  edited: false,
  url: `https://example.test/${group}.pdf#page=4`,
  replaces: null,
  ...over,
});
const rulesView = {
  sets: [],
  league: rulebooks.league,
  usah: rulebooks.usah,
  groups: [rulebooks.league, rulebooks.usah],
  topics,
  entries: viewEntries(entry),
  values: [],
  canEdit: false,
  canBind: false,
  csrf: "csrf",
  guildId,
};
const suspended = (personId, game, of) => ({
  kind: "suspended",
  hard: true,
  personId,
  game,
  of,
});
const withIssues = (list) =>
  list.map((p) =>
    p.id === "p6"
      ? { ...p, suspended: true, issues: [suspended("p6", 2, 3)] }
      : p.id === "p10"
        ? { ...p, suspended: true, issues: [suspended("p10", 1, 1)] }
        : p,
  );
const gate = {
  hash: "aaaa1111",
  lines: ["Tay is suspended · game 2 of 3", "Lu is suspended · game 1 of 1"],
};
const said = (personId, more = {}) => ({
  personId,
  status: "in",
  timing: "on_time",
  note: "",
  runningLateAt: null,
  runningLateMinutes: null,
  by: null,
  at: pinned - 3600,
  version: 0,
  ...more,
});
const row = (id, position, place) => {
  const who = people.find((p) => p.id === id);
  return {
    personId: id,
    numeral: who.number,
    name: who.name,
    position,
    sub: false,
    late: false,
    leavesEarly: false,
    ...(place ? { place } : {}),
  };
};

export async function run(kinds) {
  const { h, setKind, team, northshore } = shared;
  const { browser } = h;
  for (const kind of kinds) {
    setKind(kind);
    const size = [kind, sizes[kind].width, sizes[kind].height];
    const open = async (setup) => {
      const t = await h.open(size, (s) => {
        s.teams = [team];
        s.games = shared.games();
        s.viewer = viewer;
        setup?.(s);
      });
      await t.context.clock.install({ time: pinnedMs });
      await t.page.route(`${origin}/api/profile`, (route) =>
        route.fulfill({
          json: {
            csrf: "csrf",
            guildId,
            operator: false,
            settings: false,
            enabledModules: ["team", "sharpening"],
            server: { id: guildId, name: "Owls Hockey" },
            profile: { discord_id: "d1", name: "Kim", display_name: "Kim" },
            equipment: { epoch: 0, cyclesPerBlade: 4 },
            events: [],
            teams: [],
            hollows: [],
          },
        }),
      );
      return t;
    };
    const shot = (t, name, options) =>
      capture(t.page, `captain-${name}-${kind}`, options);
    // Scroll a line to just under the page header.
    const top = async (locator) => {
      await locator.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await locator.page().evaluate(() => window.scrollBy(0, -140));
    };
    const wait = (t) => t.page.waitForTimeout(1200);
    const column = kind === "desktop" ? { column: 1040 } : {};
    const dialog =
      kind === "desktop" ? { selector: "[role=dialog]", fit: true } : {};

    // Rules
    {
      const t = await open();
      await t.page.route(`${origin}/api/gameday/rules**`, (route) =>
        route.fulfill({ json: rulesView }),
      );
      await t.page.goto(h.url("/team/rules"));
      await t.page.locator(".gd-rule").first().waitFor();
      await wait(t);
      await shot(
        t,
        "rules",
        kind === "desktop" ? { fit: true, column: 680 } : {},
      );
      await t.context.close();
    }
    // Eligibility: tags and the Issues chip on a draft lineup, then the publish check
    {
      const t = await open((s) => {
        s.gate = gate;
        const g = northshore({
          people: withIssues(people),
          roster: { ...northshore().roster, state: "draft", staged: 0 },
        });
        s.games = [g, ...s.games.slice(1)];
      });
      await t.page.goto(`${h.url("/g1")}&tab=lineup`);
      await t.page.getByText("Suspended · 2 of 3").first().waitFor();
      await t.page.getByRole("button", { name: /^Issues/ }).click();
      await wait(t);
      await shot(t, "eligibility", column);
      await t.page.getByRole("button", { name: "Publish lineup" }).click();
      await t.page.getByRole("dialog", { name: "Publish anyway?" }).waitFor();
      await wait(t);
      await shot(t, "eligibility-publish", dialog);
      await t.context.close();
    }
    // Roll call: the warning before a suspended player is marked here
    {
      const t = await open((s) => {
        s.games = [
          northshore({
            rollCall: { by: null, at: null },
            people: withIssues(people),
          }),
          ...s.games.slice(1),
        ];
      });
      await t.page.goto(`${h.url("/g1")}&tab=roll`);
      await t.page.getByRole("button", { name: /Tay.*Mark here/ }).click();
      const warn = t.page.getByRole("dialog", { name: "Tay is suspended" });
      await warn.waitFor();
      await wait(t);
      await shot(t, "eligibility-roll-call", dialog);
      await t.context.close();
    }
    // Waitlist
    {
      const t = await open((s) => {
        s.bench = h.benchSeed({
          max: 8,
          seated: ["p1", "p2", "p3", "p4", "p5", "p7", "p8", "p9"],
          waiting: ["p10", "p11", "p6"],
          versions: Object.fromEntries(people.map((p) => [p.id, 1])),
        });
      });
      await t.page.route(`${origin}/api/gameday/bench/waitlist**`, (route) => {
        const seated = ["p1", "p2", "p3", "p4", "p5", "p7", "p8", "p9"];
        const waiting = ["p10", "p11", "p6"];
        const pos = {
          p1: "C",
          p2: "W",
          p3: "W",
          p4: "W",
          p5: "C",
          p7: "D",
          p8: "D",
          p9: "D",
          p10: "D",
          p11: "W",
          p6: "W",
        };
        return route.fulfill({
          json: {
            game: "g1",
            whoIsIn: {
              header: { skaters: { in: seated.length, max: 8 }, goalies: 0 },
              groups: [
                { key: "any", rows: seated.map((id) => row(id, pos[id])) },
                {
                  key: "waitlist",
                  rows: waiting.map((id, i) => row(id, pos[id], i + 1)),
                },
              ],
              gap: null,
              duties: [],
              viewerIsSub: false,
            },
            bench: {
              skaters: { in: seated.length, max: 8 },
              goalies: { in: 0, max: null },
            },
            may: {
              ...Object.fromEntries(
                seated.map((id) => [
                  id,
                  {
                    moveIn: false,
                    toWaitlist: false,
                    moveUp: false,
                    moveDown: false,
                  },
                ]),
              ),
              ...Object.fromEntries(
                waiting.map((id, i) => [
                  id,
                  {
                    moveIn: true,
                    toWaitlist: false,
                    moveUp: i > 0,
                    moveDown: i < waiting.length - 1,
                  },
                ]),
              ),
            },
            answered: Object.fromEntries(
              [...seated, ...waiting].map((id, i) => [
                id,
                { version: 1, at: pinned - (i + 1) * 3600 },
              ]),
            ),
            timeZone: "America/Los_Angeles",
            csrf: "csrf",
            viewer,
            guildId,
          },
        });
      });
      await t.page.goto(`${h.url("/g1")}&tab=lineup`);
      await t.page.getByRole("button", { name: /^Waitlist/ }).click();
      await t.page.getByRole("heading", { name: /^Skaters/ }).waitFor();
      await wait(t);
      await top(t.page.getByRole("heading", { name: /^Skaters/ }));
      await shot(t, "waitlist", column);
      await t.context.close();
    }
    // Notes and timing on the lineup rows
    {
      const t = await open((s) => {
        s.games = [
          northshore({
            answers: people.map((p) =>
              p.id === "p2"
                ? said(p.id, { timing: "early", note: "Gone by 7" })
                : p.id === "p3"
                  ? said(p.id, {
                      timing: "late",
                      runningLateMinutes: 10,
                      note: "Parking",
                    })
                  : p.id === "p11"
                    ? said(p.id, { timing: "late" })
                    : said(p.id),
            ),
          }),
          ...s.games.slice(1),
        ];
      });
      await t.page.goto(`${h.url("/g1")}&tab=lineup`);
      await t.page.getByText("Gone by 7").first().waitFor();
      await wait(t);
      await top(t.page.getByText("Gone by 7").first());
      await shot(t, "lineup-notes", column);
      await t.context.close();
    }
  }
  await browser.close();
}
