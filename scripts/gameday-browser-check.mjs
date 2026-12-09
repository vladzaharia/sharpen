import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright";
import {
  assertToastClear,
  fixtureMedia,
  serverIcon,
} from "./browser-media.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-gameday";
await fs.mkdir(output, { recursive: true });

const guildId = "100000000000000002";
const now = Math.floor(Date.now() / 1000);
const people = [
  ["p1", "Kim Lee", "19"],
  ["p2", "Sam Ortiz", "7"],
  ["p3", "Jo Park", "12"],
  ["p4", "Alex Wu", "88"],
  ["p5", "Riley Fox", "31"],
  ["p6", "Dana Cruz", "1"],
  ["p7", "Max Hill", "4"],
].map(([id, name, number]) => ({ id, name, number, discordId: `d${id}` }));
const slots = [
  ["G1", "p6", "G"],
  ["L1C", "p1", "C"],
  ["L1W1", "p2", "W"],
  ["L1W2", "p3", "W"],
  ["P1L", "p4", "D"],
  ["P1R", "p5", "D"],
].map(([slot, personId, position]) => ({
  slot,
  personId,
  position,
  line: 1,
  locked: false,
}));

function game(id, overrides = {}) {
  return {
    id,
    teamId: "t1",
    team: { id: "t1", name: "Blue Team" },
    opponent: id === "g2" ? "Hawks" : "Wolves",
    kind: "league",
    status: "scheduled",
    startsAt: now + 38 * 60,
    date: "2026-12-09",
    rink: "Rink 2",
    note: "",
    lockerRoom: null,
    jersey: null,
    result: null,
    rollCall: { by: null, at: null },
    people,
    roster: { state: "published", revision: 1, slots },
    answers: [
      {
        personId: "p3",
        status: "in",
        timing: "",
        note: "",
        runningLateAt: now + 20 * 60,
        by: null,
        at: now,
        version: 0,
      },
      {
        personId: "p7",
        status: "out",
        timing: "",
        note: "",
        runningLateAt: null,
        by: null,
        at: now,
        version: 0,
      },
    ],
    attendance: [],
    mvp: null,
    alerts: [],
    revision: 1,
    ...overrides,
  };
}

const sizes = [
  ["phone", 390, 844],
  ["tablet", 820, 1180],
  ["desktop", 1440, 900],
];
const browser = await chromium.launch({ headless: true });
const failures = [];

async function open(size, setup) {
  const [, width, height] = size;
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await fixtureMedia(page);
  const writes = [];
  const waiters = [];
  const written = async (trigger, match = () => true) => {
    const landed = new Promise((resolve) =>
      waiters.push((payload) => {
        if (!match(payload)) return false;
        resolve(payload);
        return true;
      }),
    );
    await trigger();
    return landed;
  };
  const server = {
    games: [game("g1")],
    today: null,
    action: null,
    attendance: new Map(),
    revision: 1,
    rollCall: null,
  };
  setup?.(server);
  await page.route(`${origin}/api/**`, async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === "/api/servers" || path === "/api/profile-servers")
      return route.fulfill({
        json: {
          servers:
            path === "/api/servers"
              ? []
              : [{ id: guildId, name: "Ice Owls", icon: serverIcon }],
        },
      });
    if (path === "/api/profile")
      return route.fulfill({
        json: {
          csrf: "csrf",
          guildId,
          operator: false,
          server: { id: guildId, name: "Ice Owls", icon: serverIcon },
          profile: {
            discord_id: "200000000000000001",
            name: "Vlad",
            display_name: "Vlad",
          },
          equipment: { epoch: 0, cyclesPerBlade: 6 },
          events: [],
          teams: [],
          hollows: [],
        },
      });
    if (path === "/api/gameday/today") {
      if (server.today) return server.today(route);
      return route.fulfill({
        json: {
          date: "2026-12-09",
          games: server.games,
          timeZone: "America/Los_Angeles",
          csrf: "csrf",
          guildId,
        },
      });
    }
    if (path === "/api/gameday/game") {
      const found = server.games.find(
        (g) => g.id === url.searchParams.get("id"),
      );
      if (!found)
        return route.fulfill({
          status: 404,
          json: { error: "Game not found.", code: "unknown-game" },
        });
      const rows = [...server.attendance.values()];
      const snapshot = {
        ...found,
        rollCall: server.rollCall ?? found.rollCall,
        attendance: [...found.attendance, ...rows],
        revision: server.revision,
      };
      if (url.searchParams.get("since") === String(server.revision))
        return route.fulfill({
          json: { unchanged: true, revision: server.revision },
        });
      return route.fulfill({
        json: {
          ...snapshot,
          timeZone: "America/Los_Angeles",
          csrf: "csrf",
          guildId,
        },
      });
    }
    if (path === "/api/gameday/action") {
      const payload = route.request().postDataJSON();
      writes.push(payload);
      for (const waiter of [...waiters])
        if (waiter(payload)) waiters.splice(waiters.indexOf(waiter), 1);
      if (server.action) {
        let handled = false;
        const answered = {
          fulfill: (answer) => {
            handled = true;
            return route.fulfill(answer);
          },
        };
        await server.action(answered, payload);
        if (handled) return;
      }
      server.revision += 1;
      if (payload.action === "attendance-confirm")
        server.rollCall = { by: "Vlad", at: now };
      if (payload.action === "attendance-all-showed")
        server.rollCall = { by: "Vlad", at: now };
      if (payload.action === "attendance-mark") {
        const before = server.attendance.get(payload.personId);
        const row = {
          personId: payload.personId,
          status: payload.status,
          source: "app",
          by: "Vlad",
          at: now,
          deviceAt: payload.deviceAt,
          sheetPlayed: null,
          disagreement: null,
          version: before ? before.version + 1 : 0,
        };
        server.attendance.set(payload.personId, row);
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: row,
            revision: server.revision,
          },
        });
      }
      if (payload.action === "attendance-all-showed") {
        const rows = [];
        for (const p of people.slice(0, 6))
          if (!server.attendance.get(p.id)?.status) {
            const row = {
              personId: p.id,
              status: payload.noShow?.includes(p.id) ? "no_show" : "here",
              source: "app",
              by: "Vlad",
              at: now,
              deviceAt: null,
              sheetPlayed: null,
              disagreement: null,
              version: 0,
            };
            server.attendance.set(p.id, row);
          }
        for (const row of server.attendance.values())
          rows.push({
            personId: row.personId,
            status: row.status,
            version: row.version,
          });
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: {
              marked: rows.length,
              skipped: [],
              rows,
              confirmed: { by: "Vlad", at: now },
            },
            revision: server.revision,
          },
        });
      }
      return route.fulfill({
        json: {
          saved: true,
          changed: true,
          current: null,
          revision: server.revision,
        },
      });
    }
    if (process.env.SHARPEN_DEBUG) console.log("unmocked", path);
    return route.fulfill({ status: 503, json: { error: "Unavailable." } });
  });
  if (process.env.SHARPEN_DEBUG)
    page.on("console", (m) => console.log("console", m.text()));
  return { page, context, server, writes, written, errors, size };
}

const shot = (t, name) =>
  t.page.screenshot({ path: `${output}/${name}-${t.size[0]}.png` });
const noOverflow = async (t, label) => {
  const overflow = await t.page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  assert.ok(overflow <= 0, `${label} ${t.size[0]} is ${overflow}px too wide`);
};
const url = (path = "") => `${origin}/apps/gameday${path}?guild=${guildId}`;

try {
  for (const size of sizes) {
    // Chooser states.
    {
      const t = await open(size, (s) => (s.games = []));
      await t.page.goto(url());
      await t.page.getByText("No upcoming games.").waitFor();
      await noOverflow(t, "none");
      await shot(t, "chooser-none");
      await t.context.close();
    }
    {
      const t = await open(size);
      await t.page.goto(url());
      await t.page.waitForURL(`${origin}/apps/gameday/g1?guild=${guildId}`);
      await t.page
        .getByRole("heading", { name: "Blue Team vs Wolves" })
        .waitFor();
      assert.equal(
        await t.page
          .getByRole("heading", { name: "Game Day", exact: true })
          .count(),
        1,
      );
      await t.context.close();
    }
    {
      const t = await open(
        size,
        (s) =>
          (s.games = [game("g1"), game("g2", { startsAt: now + 3 * 3600 })]),
      );
      await t.page.goto(url());
      const open_ = t.page.getByRole("button", { name: "Open" });
      await open_.waitFor();
      assert.ok(await open_.isDisabled(), "Open waits for a choice");
      await shot(t, "chooser-several");
      await t.page.getByRole("radio", { name: /Hawks/ }).check();
      await open_.click();
      await t.page
        .getByRole("heading", { name: "Blue Team vs Hawks" })
        .waitFor();
      await noOverflow(t, "several");
      await t.context.close();
    }
    for (const [name, status, code, text] of [
      ["denied", 403, "not-captain", "Captains and alternates only."],
      ["teams-off", 403, "teams-off", "Teams is off."],
    ]) {
      const t = await open(size, (s) => {
        s.today = (route) =>
          route.fulfill({
            status,
            json: {
              error:
                code === "teams-off"
                  ? "Teams is off."
                  : "Captains and alternates only.",
              code,
            },
          });
      });
      await t.page.goto(url());
      await t.page.getByText(text).waitFor();
      await t.page.getByRole("link", { name: "Apps" }).waitFor();
      await shot(t, `chooser-${name}`);
      await t.context.close();
    }
    {
      const t = await open(
        size,
        (s) => (s.games = [game("g1", { status: "cancelled" })]),
      );
      await t.page.goto(url("/g1"));
      await t.page.getByText("Cancelled.").waitFor();
      await t.page.getByRole("link", { name: "Change game" }).waitFor();
      await shot(t, "chooser-closed");
      await t.context.close();
    }
    {
      const t = await open(size, (s) => {
        s.today = (route) => route.abort("failed");
      });
      await t.page.goto(url());
      await t.page.getByText("You are offline.").waitFor();
      await t.page.getByRole("button", { name: "Retry" }).first().waitFor();
      await shot(t, "chooser-offline");
      await t.context.close();
    }

    // Marking, All showed.
    {
      const t = await open(size);
      await t.page.goto(url("/g1"));
      const kim = t.page.locator(".player-row-label", { hasText: "Kim Lee" });
      await kim.waitFor();
      await t.page.getByText("Running late").waitFor();
      await shot(t, "rollcall");
      const first = await t.written(() => kim.click());
      assert.deepEqual(
        {
          action: first.action,
          status: first.status,
          expectedVersion: first.expectedVersion,
          personId: first.personId,
        },
        {
          action: "attendance-mark",
          status: "here",
          expectedVersion: null,
          personId: "p1",
        },
      );
      assert.match(first.opId, /^[0-9a-f-]{36}$/);
      await t.page.getByText("#19 Kim Lee · Here").waitFor();
      await kim.and(t.page.locator("[aria-pressed=true]")).waitFor();
      // A running-late player is marked Late with one tap.
      const jo = await t.written(() =>
        t.page.locator(".player-row-label", { hasText: "Jo Park" }).click(),
      );
      assert.equal(jo.status, "late");
      await t.page.locator(".badge", { hasText: "Late" }).waitFor();
      // More: No-show, then Clear.
      await t.page.getByRole("button", { name: "More for Sam Ortiz" }).click();
      const noShow = await t.written(() =>
        t.page.getByRole("button", { name: "No-show" }).click(),
      );
      assert.equal(noShow.status, "no_show");
      await t.page.locator(".badge", { hasText: "No-show" }).waitFor();
      const undo = await t.written(() =>
        t.page.getByRole("button", { name: "Undo" }).click(),
      );
      assert.equal(undo.status, null);
      assert.equal(undo.expectedVersion, 0);
      await shot(t, "rollcall-marked");
      // Filters keep Missing to those who are not marked.
      await t.page.getByRole("button", { name: /^Missing/ }).click();
      assert.equal(
        await t.page
          .locator(".player-row")
          .filter({ hasText: "Kim Lee" })
          .count(),
        0,
      );
      await t.page.getByRole("button", { name: "All", exact: true }).click();
      await t.page.getByRole("button", { name: "Options" }).click();
      await t.page
        .getByRole("button", { name: "All showed", exact: true })
        .click();
      const all = await t.written(() =>
        t.page
          .getByRole("dialog", { name: "All showed" })
          .getByRole("button", { name: "All showed" })
          .click(),
      );
      assert.equal(all.action, "attendance-all-showed");
      await t.page.getByText("Confirmed by Vlad").waitFor();
      await noOverflow(t, "rollcall");
      await shot(t, "rollcall-confirmed");
      await t.context.close();
    }

    // After the start the dock offers no-show for those still missing.
    {
      const t = await open(
        size,
        (s) => (s.games = [game("g1", { startsAt: now - 600 })]),
      );
      await t.page.goto(url("/g1"));
      await t.page.getByRole("button", { name: /Mark 6 no-show/ }).click();
      await shot(t, "rollcall-noshow-confirm");
      const sent = await t.written(() =>
        t.page.getByRole("button", { name: "Confirm no-show" }).click(),
      );
      assert.equal(sent.status, "no_show");
      await t.page.getByText("Confirmed by Vlad").waitFor();
      await t.context.close();
    }

    // Offline, then back online: the marks are saved in order.
    {
      const t = await open(size);
      await t.page.goto(url("/g1"));
      await t.page
        .locator(".player-row-label", { hasText: "Kim Lee" })
        .waitFor();
      await t.context.setOffline(true);
      await t.page.locator(".player-row-label", { hasText: "Kim Lee" }).click();
      await t.page
        .locator(".player-row-label", { hasText: "Sam Ortiz" })
        .click();
      await t.page.getByText("Offline · 2 not saved").waitFor();
      await shot(t, "rollcall-offline");
      const before = t.writes.length;
      await t.context.setOffline(false);
      await t.page.getByText("2 changes saved.").waitFor();
      await assertToastClear(t.page, `offline ${size[0]}`);
      const seen = t.writes.slice(before);
      assert.deepEqual(
        seen.map((p) => p.personId),
        ["p1", "p2"],
      );
      assert.equal(new Set(seen.map((p) => p.opId)).size, 2);
      await t.page.getByText("Offline").waitFor({ state: "detached" });
      await t.context.close();
    }

    // A failed save survives a reload and is sent with the same id.
    {
      let fail = true;
      const ids = [];
      const t = await open(size, (s) => {
        s.action = (route, payload) => {
          ids.push(payload.opId);
          if (fail)
            return route.fulfill({
              status: 503,
              json: { error: "Unavailable." },
            });
        };
      });
      await t.page.goto(url("/g1"));
      await t.page.locator(".player-row-label", { hasText: "Kim Lee" }).click();
      await t.page.getByText("Saving…").waitFor();
      await t.page.reload();
      await t.page.getByText("Saving…").waitFor();
      fail = false;
      await t.page.evaluate(() => window.dispatchEvent(new Event("online")));
      await t.page.getByText("Saving…").waitFor({ state: "detached" });
      assert.ok(ids.length >= 2);
      assert.equal(new Set(ids).size, 1, "a retry keeps its opId");
      await t.context.close();
    }

    // A conflict shows Keep and Replace.
    {
      const t = await open(size, (s) => {
        s.action = (route, payload) => {
          if (payload.expectedVersion === 4) return;
          return route.fulfill({
            json: {
              conflict: {
                current: {
                  personId: "p1",
                  status: "late",
                  source: "app",
                  by: "Sam",
                  at: now,
                  deviceAt: null,
                  sheetPlayed: null,
                  disagreement: null,
                  version: 4,
                },
                by: "Sam",
                at: now,
              },
              revision: 9,
            },
          });
        };
      });
      await t.page.goto(url("/g1"));
      await t.page.locator(".player-row-label", { hasText: "Kim Lee" }).click();
      await t.page.getByText("1 change not applied").waitFor();
      await t.page.getByRole("button", { name: "Review" }).click();
      await t.page.getByText("Sam marked Late").waitFor();
      await t.page.getByText("You marked Here").waitFor();
      await shot(t, "rollcall-conflict");
      const kept = await t.page.getByRole("button", { name: "Keep" }).count();
      assert.equal(kept, 1);
      const replaced = await t.written(() =>
        t.page.getByRole("button", { name: "Replace" }).click(),
      );
      assert.equal(replaced.status, "here");
      assert.equal(replaced.expectedVersion, 4);
      await t.page
        .getByText("1 change not applied")
        .waitFor({ state: "detached" });
      await t.context.close();
    }
    {
      const t = await open(size, (s) => {
        s.action = (route) =>
          route.fulfill({
            json: {
              conflict: {
                current: {
                  personId: "p1",
                  status: "late",
                  source: "app",
                  by: "Sam",
                  at: now,
                  deviceAt: null,
                  sheetPlayed: null,
                  disagreement: null,
                  version: 4,
                },
                by: "Sam",
                at: now,
              },
              revision: 9,
            },
          });
      });
      await t.page.goto(url("/g1"));
      await t.page.locator(".player-row-label", { hasText: "Kim Lee" }).click();
      await t.page.getByRole("button", { name: "Review" }).click();
      await t.page.getByRole("button", { name: "Keep" }).click();
      await t.page
        .getByText("1 change not applied")
        .waitFor({ state: "detached" });
      await t.context.close();
    }

    // Lineup and After tabs.
    {
      const lineupSlots = [
        ...slots,
        { slot: "L2C", personId: null, position: "C", line: 2, locked: false },
      ];
      const t = await open(size, (s) => {
        s.games = [
          game("g1", {
            team: { id: "t1", name: "Blue Team", minDressed: 5 },
            roster: {
              state: "published",
              revision: 3,
              slots: lineupSlots,
              staged: 1,
              published: {
                at: now - 600,
                by: "Vlad",
                slots: slots.map((x) => ({
                  slot: x.slot,
                  personId: x.personId,
                })),
                open: [],
              },
            },
            alerts: [
              {
                id: "a1",
                kind: "late-out",
                claimedBy: null,
                claimedById: null,
                claimedAt: null,
                slot: "L1W1",
                personId: "p2",
                suggest: { slot: "L1W1", personId: "p7", revision: 3 },
              },
            ],
          }),
        ];
      });
      await t.page.goto(url("/g1"));
      await t.page.getByRole("tab", { name: "Lineup" }).click();
      await t.page.getByRole("heading", { name: "Line 1" }).waitFor();
      await t.page.getByText("Sam Ortiz is out").waitFor();
      await t.page.getByText("1 not published").waitFor();
      await noOverflow(t, "lineup");
      await shot(t, "lineup");
      const claim = await t.written(() =>
        t.page.getByRole("button", { name: "Claim" }).click(),
      );
      assert.equal(claim.action, "alert-claim");
      assert.equal(claim.alertId, "a1");
      const apply = await t.written(() =>
        t.page.getByRole("button", { name: "Move in Max Hill" }).click(),
      );
      assert.equal(apply.action, "alert-apply");
      assert.equal(apply.slot, "L1W1");
      assert.equal(apply.revision, 3);
      // Swap two players from the player sheet.
      await t.page.locator(".player-row-label", { hasText: "Alex Wu" }).click();
      await shot(t, "lineup-sheet");
      await t.page.getByRole("button", { name: "Swap", exact: true }).click();
      const swap = await t.written(() =>
        t.page.locator(".player-row-label", { hasText: "Riley Fox" }).click(),
      );
      assert.deepEqual(
        [swap.action, swap.from, swap.to, swap.expectedRevision],
        ["roster-move", "P1L", "P1R", 3],
      );
      // Answer for a player who is out.
      await t.page.getByRole("button", { name: /^Out 1/ }).click();
      await t.page
        .locator(".player-row-label", { hasText: "Max Hill" })
        .click();
      const answered = await t.written(() =>
        t.page.getByRole("button", { name: "In", exact: true }).click(),
      );
      assert.equal(answered.action, "availability-for");
      assert.equal(answered.status, "in");
      assert.equal(answered.expectedVersion, 0);
      await t.page.getByRole("button", { name: /^Out 1/ }).click();
      const update = await t.written(() =>
        t.page.getByRole("button", { name: "Update lineup" }).click(),
      );
      assert.equal(update.action, "roster-update");
      assert.equal(update.expectedRevision, 3);
      await t.page.getByText("Lineup updated").waitFor();
      await assertToastClear(t.page, `lineup ${size[0]}`);
      // After: correct a mark, then set the MVP.
      await t.page.getByRole("tab", { name: "After" }).click();
      await t.page.getByText(/^Here 0\/6/).waitFor();
      await noOverflow(t, "after");
      await shot(t, "after");
      await t.page.locator(".player-row-label", { hasText: "Kim Lee" }).click();
      const here = await t.written(() =>
        t.page.getByRole("button", { name: "Here", exact: true }).click(),
      );
      assert.equal(here.action, "attendance-mark");
      assert.equal(here.status, "here");
      await t.page.getByRole("button", { name: "Set MVP" }).click();
      await shot(t, "after-mvp");
      const mvp = await t.written(() =>
        t.page
          .getByRole("dialog", { name: "MVP" })
          .locator(".player-row-label", { hasText: "Kim Lee" })
          .click(),
      );
      assert.deepEqual(
        [mvp.action, mvp.personId, mvp.expectedVersion],
        ["mvp-set", "p1", null],
      );
      await t.page.getByRole("button", { name: "MVP Kim Lee" }).waitFor();
      await t.context.close();
    }
  }
} finally {
  await browser.close();
}
if (failures.length) throw new Error(failures.join("\n"));
console.log("Game Day browser check passed.");
