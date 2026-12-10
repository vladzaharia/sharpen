import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright";
import {
  assertReadable,
  assertToastClear,
  fixtureMedia,
  serverIcon,
} from "./browser-media.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-gameday";
await fs.mkdir(output, { recursive: true });

const logo = (fill) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="${fill}"/></svg>`)}`;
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
    team: { id: "t1", name: "Blue Team", logo: logo("#2f6fed") },
    opponentLogo: logo("#d97706"),
    opponent: id === "g2" ? "Hawks" : "Wolves",
    kind: "league",
    status: "scheduled",
    startsAt: now + 38 * 60,
    date: "2026-12-09",
    time: "18:30",
    minutes: 75,
    source: "manual",
    restorable: true,
    // The people a nudge reaches, the viewer not among them.
    nudgeable: ["p4", "p5"],
    rink: "Rink 2",
    note: "",
    lockerRoom: null,
    jersey: null,
    result: null,
    rollCall: { by: null, at: null },
    // The server's list: the lineup but for a no-show (Riley Fox).
    mvpCandidates: ["p1", "p2", "p3", "p4", "p6"],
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
    penalties: { league: false, rows: [], held: null },
    revision: 1,
    ...overrides,
  };
}

const sizes = [
  ["phone", 390, 844],
  ["tablet", 820, 1180],
  ["desktop", Number(process.env.SHARPEN_DESKTOP_WIDTH) || 1440, 900],
];
const calledOff = (item) => ["cancelled", "postponed"].includes(item.status);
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
  const written = async (trigger, match = () => true) => {
    const landed = page.waitForRequest(
      (request) =>
        new URL(request.url()).pathname === "/api/gameday/action" &&
        match(request.postDataJSON()),
      { timeout: 10_000 },
    );
    await trigger();
    return (await landed).postDataJSON();
  };
  /** The answer to the next matching write, once the page has it. */
  const answered = (match) =>
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/gameday/action" &&
        match(response.request().postDataJSON()),
      { timeout: 10_000 },
    );
  const server = {
    games: [game("g1")],
    today: null,
    action: null,
    attendance: new Map(),
    revision: 1,
    rollCall: null,
    csrf: "csrf",
    viewer: { discordId: "200000000000000001", personId: null },
    unseen: new Set(),
    refused: 0,
    // What this page last saw of a game, when someone else changed it since.
    shown: new Map(),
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
          settings: false,
          enabledModules: ["team", "sharpening"],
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
          games: server.games.filter((item) => !calledOff(item)),
          calledOff: server.games.filter(calledOff),
          teams: [{ id: "t1", name: "Blue Team", logo: logo("#2f6fed") }],
          timeZone: "America/Los_Angeles",
          csrf: server.csrf,
          viewer: server.viewer,
          guildId,
        },
      });
    }
    if (path === "/api/gameday/game") {
      const found =
        server.shown.get(url.searchParams.get("id")) ??
        server.games.find((g) => g.id === url.searchParams.get("id"));
      if (!found)
        return route.fulfill({
          status: 404,
          json: { error: "Game not found.", code: "unknown-game" },
        });
      const rows = [...server.attendance.values()].filter(
        (row) => !server.unseen.has(row.personId),
      );
      const snapshot = {
        ...found,
        rollCall: server.rollCall ?? found.rollCall,
        attendance: [...found.attendance, ...rows],
        revision: server.revision,
      };
      if (url.searchParams.get("since") === String(server.revision))
        return route.fulfill({
          json: {
            unchanged: true,
            revision: server.revision,
            csrf: server.csrf,
            viewer: server.viewer,
          },
        });
      return route.fulfill({
        json: {
          ...snapshot,
          timeZone: "America/Los_Angeles",
          csrf: server.csrf,
          viewer: server.viewer,
          guildId,
        },
      });
    }
    if (path === "/api/gameday/action") {
      const payload = route.request().postDataJSON();
      writes.push(payload);
      if (process.env.SHARPEN_DEBUG)
        console.log("write", JSON.stringify(payload));
      if (route.request().headers()["x-csrf-token"] !== server.csrf) {
        server.refused += 1;
        return route.fulfill({
          status: 403,
          json: { error: "This page is out of date.", code: "stale-page" },
        });
      }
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
      const g = server.games.find((item) => item.id === payload.gameId);
      const lineupConflict = (expected) => {
        if (!g?.roster || expected === g.roster.revision) return null;
        server.shown.delete(g.id);
        return route.fulfill({
          json: {
            conflict: {
              current: { ...g.roster },
              by: "Sam",
              at: now,
            },
            revision: server.revision,
          },
        });
      };
      const lineupSaved = () => {
        g.roster = { ...g.roster, revision: g.roster.revision + 1 };
        server.revision += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: {
              state: g.roster.state,
              revision: g.roster.revision,
              staged: g.roster.staged ?? 0,
            },
            revision: server.revision,
          },
        });
      };
      if (g && payload.action === "availability-for") {
        // The server's rule: no row inserts, the stored value again is a no-op,
        // and a changed answer moves the lineup's revision.
        const row = g.answers.find((a) => a.personId === payload.personId);
        const rosterFrom = g.roster?.revision ?? null;
        if (row && row.status === payload.status)
          return route.fulfill({
            json: {
              saved: true,
              changed: false,
              current: { ...row, rosterFrom, rosterRevision: rosterFrom },
              revision: server.revision,
            },
          });
        if (row && row.version !== payload.expectedVersion) {
          server.shown.delete(g.id);
          return route.fulfill({
            json: {
              conflict: { current: row ?? null, by: row?.by ?? "Sam", at: now },
              revision: server.revision,
            },
          });
        }
        const next = {
          timing: "",
          note: "",
          runningLateAt: null,
          ...row,
          personId: payload.personId,
          status: payload.status,
          by: "Vlad",
          at: now,
          version: row ? row.version + 1 : 0,
        };
        g.answers = [
          ...g.answers.filter((a) => a.personId !== payload.personId),
          next,
        ];
        if (g.roster) g.roster.revision += 1;
        server.revision += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: {
              ...next,
              rosterFrom,
              rosterRevision: g.roster?.revision ?? null,
            },
            revision: server.revision,
          },
        });
      }
      if (g && payload.action === "mvp-set") {
        if ((g.mvp?.version ?? null) !== payload.expectedVersion) {
          server.shown.delete(g.id);
          return route.fulfill({
            json: {
              conflict: { current: g.mvp, by: g.mvp?.by ?? "Sam", at: now },
              revision: server.revision,
            },
          });
        }
        g.mvp = payload.personId
          ? {
              personId: payload.personId,
              by: "Vlad",
              byId: server.viewer.discordId,
              at: now,
              version: g.mvp ? g.mvp.version + 1 : 0,
            }
          : null;
        server.revision += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: g.mvp,
            revision: server.revision,
          },
        });
      }
      if (
        g &&
        [
          "roster-move",
          "roster-publish",
          "roster-update",
          "roster-rebuild",
        ].includes(payload.action)
      ) {
        const refused = lineupConflict(payload.expectedRevision);
        if (refused) return refused;
        if (payload.action === "roster-move") {
          const from = g.roster.slots.find((x) => x.slot === payload.from);
          const to = g.roster.slots.find((x) => x.slot === payload.to);
          g.roster.slots = g.roster.slots.map((x) =>
            x === from
              ? { ...x, personId: to.personId }
              : x === to
                ? { ...x, personId: from.personId }
                : x,
          );
        }
        return lineupSaved();
      }
      if (g && payload.action === "alert-apply") {
        const refused = lineupConflict(payload.revision);
        if (refused) return refused;
        g.alerts = g.alerts.filter((a) => a.id !== payload.alertId);
        return lineupSaved();
      }
      if (payload.action === "game-add") {
        const added = game("g9", {
          opponent: payload.opponent ?? "Wolves",
          date: payload.date,
          time: payload.time,
          startsAt: now + 7 * 86_400,
          rink: payload.rink || null,
        });
        server.games.push(added);
        server.revision += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: { gameId: added.id, status: "scheduled" },
            revision: server.revision,
          },
        });
      }
      if (
        g &&
        ["game-cancel", "game-restore", "game-edit"].includes(payload.action)
      ) {
        if (payload.action === "game-cancel") g.status = "cancelled";
        if (payload.action === "game-restore") g.status = "scheduled";
        if (payload.action === "game-edit")
          Object.assign(g, {
            ...(payload.time ? { time: payload.time } : {}),
            ...(payload.rink !== undefined ? { rink: payload.rink } : {}),
          });
        server.revision += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: { gameId: g.id, status: g.status },
            revision: server.revision,
          },
        });
      }
      if (g && payload.action === "game-nudge")
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: server.quiet
              ? { queued: 0, at: now, quiet: true }
              : { queued: g.nudgeable.length, at: now, quiet: false },
            revision: server.revision,
          },
        });
      if (g && payload.action === "alert-claim")
        g.alerts = g.alerts.map((a) =>
          a.id === payload.alertId ? { ...a, claimedBy: "Vlad" } : a,
        );
      if (payload.action === "attendance-mark") {
        // The server's version rule: a conflict only when the row exists, its
        // status differs and the expected version is not the stored one.
        const before = server.attendance.get(payload.personId);
        if (
          before &&
          before.status !== payload.status &&
          before.version !== payload.expectedVersion
        ) {
          server.unseen.delete(payload.personId);
          return route.fulfill({
            json: {
              conflict: { current: before, by: before.by, at: before.at },
              revision: server.revision,
            },
          });
        }
        if (before && before.status === payload.status)
          return route.fulfill({
            json: {
              saved: true,
              changed: false,
              current: before,
              revision: server.revision,
            },
          });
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
          byId: server.viewer.discordId,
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
              byId: server.viewer.discordId,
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
  // Every flow ends with no uncaught page error.
  const close = context.close.bind(context);
  context.close = async () => {
    await close();
    assert.deepEqual(errors, [], `page errors at ${width}px`);
  };
  return { page, context, server, writes, written, answered, errors, size };
}

/** Words that describe the system, or that the guide renamed, never show. */
const FORBIDDEN = [
  /Not applied/,
  /Saves when online/,
  /\bMissing\b/,
  /\bTBD\b/,
  /Mark Here/,
  /answered (In|Out|Maybe)\b/,
  /Here \d+ of \d+/,
  /\b1 no-shows\b/,
];
/** The UI rules that can be read off the page; every screenshot is taken under them. */
const guide = async (t, name) => {
  const found = await t.page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const overlay =
      ".modal, .sheet, .select-popup, [data-base-ui-toast], .toast, .tour-spot, .coach";
    const wide = [];
    const shadows = [];
    for (const node of document.querySelectorAll("body *")) {
      const box = node.getBoundingClientRect();
      if (
        box.width &&
        box.right > width + 1 &&
        !node.closest(".sr-only, [hidden], .sheet-viewport, .modal-viewport") &&
        getComputedStyle(node).position !== "fixed"
      )
        wide.push(`${node.tagName}.${node.className}`);
      if (
        getComputedStyle(node).boxShadow !== "none" &&
        !node.closest(overlay) &&
        !node.matches(".scrim, .layer, [class*=viewport]")
      )
        shadows.push(`${node.tagName}.${node.className}`);
    }
    // A row shows an icon only for a state it has: never an empty ring or an action icon on every row.
    const icons = [];
    for (const row of document.querySelectorAll(".player-row")) {
      const stray = [...row.querySelectorAll("svg")].filter(
        (icon) => !icon.closest(".roll-mark"),
      );
      if (
        stray.length ||
        (row.matches(".player-row--none, .player-row--running") &&
          row.querySelector("svg"))
      )
        icons.push(row.textContent?.slice(0, 20));
    }
    return { wide, shadows, icons, text: document.body.textContent };
  });
  const where = `${name} ${t.size[0]}`;
  assert.deepEqual(found.wide, [], `${where}: wider than the viewport`);
  assert.deepEqual(found.shadows, [], `${where}: a shadow outside an overlay`);
  assert.deepEqual(found.icons, [], `${where}: an icon on every row`);
  for (const word of FORBIDDEN)
    assert.ok(!word.test(found.text), `${where}: shows ${word}`);
};
const shot = async (t, name) => {
  await guide(t, name);
  await t.page.screenshot({ path: `${output}/${name}-${t.size[0]}.png` });
};
const noOverflow = async (t, label) => {
  const overflow = await t.page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  assert.ok(overflow <= 0, `${label} ${t.size[0]} is ${overflow}px too wide`);
};
// Sam marked Kim Late after this page loaded.
const samMarkedKim = (s) => {
  s.attendance.set("p1", {
    personId: "p1",
    status: "late",
    source: "app",
    by: "Sam",
    byId: "dp2",
    at: now,
    deviceAt: null,
    sheetPlayed: null,
    disagreement: null,
    version: 4,
  });
  s.unseen.add("p1");
  s.revision = 5;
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
      assert.ok(
        await t.page.getByRole("radio", { name: /Wolves/ }).isChecked(),
        "the soonest game is preselected",
      );
      assert.ok(await open_.isEnabled(), "Open is ready");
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
      await t.page.getByRole("link", { name: "Home base" }).waitFor();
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
      await assertReadable(
        t.page,
        ".jersey-number > [aria-hidden]",
        "jersey number",
      );
      // The rink test: every mark is a named button of at least 44 px.
      for (const name of [
        "Mark Kim Lee here",
        "Mark Jo Park late",
        "Mark Dana Cruz here",
      ]) {
        const box = await t.page.getByRole("button", { name }).boundingBox();
        assert.ok(box && box.height >= 44, `${name} is ${box?.height}px tall`);
      }
      const more = await t.page
        .getByRole("button", { name: "More for Kim Lee" })
        .boundingBox();
      assert.ok(more && more.width >= 44 && more.height >= 44);
      await t.page.getByText(/^Next #/).waitFor();
      assert.equal(
        await t.page.locator(".player-panel").count(),
        1,
        "one panel for the list",
      );
      assert.equal(await t.page.locator(".chip").count(), 0);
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
      await t.page.getByText(/^Next #/).waitFor();
      // A double tap is one mark, not a mark and a clear.
      await kim.click();
      assert.equal(await kim.getAttribute("aria-pressed"), "true");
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
      const badge = t.page.locator(".badge", { hasText: "No-show" });
      await badge.waitFor();
      assert.match(await badge.getAttribute("class"), /badge--neutral/);
      const undo = await t.written(() =>
        t.page.getByRole("button", { name: "Undo" }).click(),
      );
      assert.equal(undo.status, null);
      assert.equal(undo.expectedVersion, 0);
      await shot(t, "rollcall-marked");
      // Filters keep Not marked to those who are not marked.
      await t.page.getByRole("button", { name: /^Not marked/ }).click();
      assert.equal(
        await t.page
          .locator(".player-row")
          .filter({ hasText: "Kim Lee" })
          .count(),
        0,
      );
      await t.page.getByRole("button", { name: /^All 6/ }).click();
      // An Out player who shows up is asked first.
      await t.page.locator("summary", { hasText: "Out" }).click();
      await t.page.getByRole("button", { name: "Mark Max Hill here" }).click();
      const anyway = t.page.getByRole("dialog", { name: "Here anyway?" });
      await anyway.waitFor();
      await shot(t, "rollcall-anyway");
      await anyway.getByRole("button", { name: "Cancel" }).click();
      await anyway.waitFor({ state: "detached" });
      const max = await t.written(async () => {
        await t.page
          .getByRole("button", { name: "Mark Max Hill here" })
          .click();
        await t.page
          .getByRole("dialog", { name: "Here anyway?" })
          .getByRole("button", { name: "Mark here" })
          .click();
      });
      assert.equal(max.personId, "p7");
      assert.equal(max.status, "here");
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
      await t.page.getByRole("button", { name: /Mark 6 no-shows/ }).click();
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
      // A mark that is not saved yet is drawn differently from a saved one.
      assert.equal(await t.page.locator(".player-row.is-queued").count(), 2);
      assert.equal(
        await t.page
          .locator(".player-row.is-queued .roll-mark")
          .first()
          .evaluate((node) => getComputedStyle(node).borderStyle),
        "dashed",
      );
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
      assert.equal(await t.page.locator(".player-row.is-queued").count(), 0);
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
      // The sender only sends a mark once it is stored.
      await t.written(() =>
        t.page.locator(".player-row-label", { hasText: "Kim Lee" }).click(),
      );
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

    // A refused save is held: the row says so, and Discard asks first.
    {
      const t = await open(size, (s) => {
        s.action = (route) =>
          route.fulfill({
            status: 403,
            json: { error: "Not allowed.", code: "not-captain" },
          });
      });
      await t.page.goto(url("/g1"));
      await t.page.locator(".game-logos .team-logo").first().waitFor();
      await t.page.locator(".player-row-label", { hasText: "Kim Lee" }).click();
      await t.page
        .locator(".player-row", { hasText: "Kim Lee" })
        .locator(".badge", { hasText: "Not saved" })
        .waitFor();
      await shot(t, "rollcall-held");
      await t.page.getByRole("button", { name: "Discard" }).click();
      await t.page.getByRole("button", { name: "Discard all" }).waitFor();
      await shot(t, "rollcall-held-discard");
      await t.page.getByRole("button", { name: "Discard all" }).click();
      await t.page.locator(".player-row.is-exception").waitFor({
        state: "detached",
      });
      await noOverflow(t, `held ${size[0]}`);
      await t.context.close();
    }

    // A conflict shows Keep and Replace.
    {
      const t = await open(size, samMarkedKim);
      await t.page.goto(url("/g1"));
      await t.page.locator(".player-row-label", { hasText: "Kim Lee" }).click();
      await t.page.locator(".conflict-line").waitFor();
      await t.page
        .locator(".player-row", { hasText: "Kim Lee" })
        .locator(".badge", { hasText: "Changed" })
        .waitFor();
      await t.page.getByRole("button", { name: "Review" }).click();
      await t.page.getByText("Sam marked late").waitFor();
      await t.page.getByText("You marked here").waitFor();
      await shot(t, "rollcall-conflict");
      const kept = await t.page.getByRole("button", { name: "Keep" }).count();
      assert.equal(kept, 1);
      const replaced = await t.written(() =>
        t.page.getByRole("button", { name: "Replace" }).click(),
      );
      assert.equal(replaced.status, "here");
      assert.equal(replaced.expectedVersion, 4);
      await t.page.locator(".conflict-line").waitFor({ state: "detached" });
      await t.page.getByText("#19 Kim Lee · Here").waitFor();
      assert.equal(t.server.attendance.get("p1").status, "here");
      await t.context.close();
    }
    {
      const t = await open(size, samMarkedKim);
      await t.page.goto(url("/g1"));
      await t.page.locator(".player-row-label", { hasText: "Kim Lee" }).click();
      await t.page.getByRole("button", { name: "Review" }).click();
      await t.page.getByRole("button", { name: "Keep" }).click();
      await t.page.locator(".conflict-line").waitFor({ state: "detached" });
      assert.equal(t.server.attendance.get("p1").status, "late");
      assert.equal(t.server.attendance.get("p1").version, 4);
      await t.context.close();
    }

    // A new token after load: the mark is refused once, then saved.
    {
      const t = await open(size);
      await t.page.goto(url("/g1"));
      const kim = t.page.locator(".player-row-label", { hasText: "Kim Lee" });
      await kim.waitFor();
      t.server.csrf = "csrf-2";
      let attempts = 0;
      await t.written(
        () => kim.click(),
        (p) => p.personId === "p1" && ++attempts === 2,
      );
      await t.page.getByText("#19 Kim Lee · Here").waitFor();
      await kim.and(t.page.locator("[aria-pressed=true]")).waitFor();
      await t.page.getByText("Saving…").waitFor({ state: "detached" });
      assert.equal(t.server.refused, 1);
      assert.equal(t.server.attendance.get("p1").status, "here");
      const sent = t.writes.filter((p) => p.personId === "p1");
      assert.equal(sent.length, 2);
      assert.equal(new Set(sent.map((p) => p.opId)).size, 1);
      await t.context.close();
    }

    // Lineup and After tabs.
    const lineupGame = (overrides = {}) =>
      game("g1", {
        team: {
          id: "t1",
          name: "Blue Team",
          logo: logo("#2f6fed"),
          minDressed: 8,
        },
        rollCall: { by: "Sam", at: now },
        roster: {
          state: "published",
          revision: 3,
          slots: [
            ...slots,
            {
              slot: "L2C",
              personId: null,
              position: "C",
              line: 2,
              locked: false,
            },
          ],
          staged: 1,
          published: {
            at: now - 600,
            by: "Vlad",
            slots: slots.map((x) => ({ slot: x.slot, personId: x.personId })),
            open: [],
          },
        },
        alerts: [],
        ...overrides,
      });
    const alert = (id, kind, more = {}) => ({
      id,
      kind,
      claimedBy: null,
      claimedById: null,
      claimedAt: null,
      slot: null,
      personId: null,
      suggest: null,
      ...more,
    });
    const tab = (t, name) => t.page.getByRole("tab", { name, exact: true });
    const row = (t, name) =>
      t.page.locator(".player-row-label", { hasText: name });
    {
      const t = await open(size, (s) => {
        s.games = [
          lineupGame({
            alerts: [
              alert("a1", "late-out", {
                slot: "L1W1",
                personId: "p2",
                suggest: { slot: "L1W1", personId: "p7", revision: 3 },
              }),
              alert("a2", "late-in", { personId: "p3" }),
              alert("a3", "goalie-out", {
                personId: "p6",
                claimedBy: "Sam",
                claimedById: "dp2",
                claimedAt: now,
              }),
              alert("a4", "below-min"),
              alert("a5", "sheet-differs"),
            ],
          }),
        ];
      });
      await t.page.goto(`${url("/g1")}&tab=lineup`);
      await t.page.getByText("Late out · Sam Ortiz (Line 1)").waitFor();
      assert.deepEqual(await t.page.getByRole("tab").allTextContents(), [
        "Lineup",
        "Roll call",
        "After",
      ]);
      await tab(t, "Lineup")
        .and(t.page.locator("[aria-selected=true]"))
        .waitFor();
      await t.page.getByText("Late out · Sam Ortiz (Line 1)").waitFor();
      await t.page.getByText("Late in · Jo Park").waitFor();
      await t.page.getByText("Goalie out · Dana Cruz").waitFor();
      await t.page.getByText("Sam is on it").waitFor();
      await t.page.getByText("In 1 · need 8").waitFor();
      await t.page.getByText("Game sheet differs").waitFor();
      await noOverflow(t, "lineup");
      await shot(t, "lineup-alerts");
      // Someone else's claim never stops this Captain: the goalie alert keeps Dismiss.
      const goalie = t.page.locator(".alert-banner", { hasText: "Goalie out" });
      assert.equal(await goalie.getByRole("button").count(), 1);
      // The offer claims, then applies on the revision it was made for.
      const applied = t.answered((p) => p.action === "alert-apply");
      const apply = await t.written(
        () => t.page.getByRole("button", { name: /^Max Hill →/ }).click(),
        (p) => p.action === "alert-apply",
      );
      await applied;
      const claim = t.writes.find((p) => p.action === "alert-claim");
      assert.equal(claim?.alertId, "a1");
      assert.ok(
        t.writes.indexOf(claim) <
          t.writes.findIndex((p) => p.action === "alert-apply"),
      );
      assert.deepEqual(
        [apply.slot, apply.personId, apply.revision],
        ["L1W1", "p7", 3],
      );
      // Dealt with, it stays where it was until dismissed.
      await t.page
        .locator(".alert-banner")
        .first()
        .getByText("Dealt with")
        .waitFor();
      // Dismiss hides it here only; the list keeps its place.
      await t.page
        .locator(".alert-banner", { hasText: "Game sheet differs" })
        .getByRole("button", { name: "Dismiss" })
        .click();
      await t.page
        .getByText("Game sheet differs")
        .waitFor({ state: "detached" });
      await shot(t, "lineup");
      // A move from the player sheet goes out on the revision the apply saved.
      await row(t, "Alex Wu").click();
      await t.page.getByRole("dialog", { name: "#88 Alex Wu" }).waitFor();
      await noOverflow(t, "lineup sheet");
      await shot(t, "lineup-sheet");
      const moved = t.answered((p) => p.action === "roster-move");
      const swap = await t.written(
        () =>
          t.page
            .getByRole("dialog", { name: "#88 Alex Wu" })
            .getByLabel("Slot")
            .selectOption("P1R"),
        (p) => p.action === "roster-move",
      );
      assert.deepEqual(
        [swap.from, swap.to, swap.expectedRevision],
        ["P1L", "P1R", 4],
      );
      await moved;
      await t.page
        .getByRole("dialog", { name: "#88 Alex Wu" })
        .waitFor({ state: "detached" });
      // Two answers in a row: the second waits for the first's version.
      await row(t, "Riley Fox").click();
      const sheet = t.page.getByRole("dialog", { name: "#31 Riley Fox" });
      await sheet.waitFor();
      const out = await t.written(
        () => sheet.getByRole("button", { name: "Out", exact: true }).click(),
        (p) => p.action === "availability-for",
      );
      assert.deepEqual([out.status, out.expectedVersion], ["out", null]);
      const back = await t.written(
        () => sheet.getByRole("button", { name: "In", exact: true }).click(),
        (p) => p.action === "availability-for" && p.status === "in",
      );
      assert.equal(back.expectedVersion, 0);
      await t.page.keyboard.press("Escape");
      await sheet.waitFor({ state: "detached" });
      assert.equal(
        t.server.games[0].answers.find((a) => a.personId === "p5")?.status,
        "in",
      );
      // Update goes out after everything before it, on the revision the two answers left (each moves it).
      await t.page.getByText("Saving…").waitFor({ state: "detached" });
      const update = await t.written(
        () => t.page.getByRole("button", { name: "Update lineup" }).click(),
        (p) => p.action === "roster-update",
      );
      assert.equal(update.expectedRevision, 7);
      await t.page.getByText("Lineup updated").waitFor();
      await assertToastClear(t.page, `lineup ${size[0]}`);
      // After: correct a mark, then choose the MVP.
      await tab(t, "After").click();
      assert.match(t.page.url(), /tab=after/);
      // A receipt from the Lineup tab does not follow to After.
      await t.page.locator(".toast").waitFor({ state: "detached" });
      // The summary cells are apart and each holds its own text.
      const cells = await t.page.evaluate(() =>
        [
          ...document.querySelectorAll(".filter-chips .segmented > .button"),
        ].map((b) => {
          const r = b.getBoundingClientRect();
          return {
            left: r.left,
            right: r.right,
            fits: b.scrollWidth <= b.clientWidth,
          };
        }),
      );
      assert.equal(cells.length, 4);
      cells.forEach((c, i) => {
        assert.ok(c.fits, `after ${size[0]}: summary cell ${i} overflows`);
        if (i)
          assert.ok(
            c.left - cells[i - 1].right >= 4,
            `after ${size[0]}: summary cells ${i - 1} and ${i} touch`,
          );
      });
      await t.page
        .getByRole("button", { name: "Choose MVP" })
        .first()
        .waitFor();
      await noOverflow(t, "after");
      await shot(t, "after");
      await row(t, "Kim Lee").click();
      const here = await t.written(
        () =>
          t.page
            .getByRole("dialog", { name: "Kim Lee" })
            .getByRole("button", { name: "Here", exact: true })
            .click(),
        (p) => p.action === "attendance-mark",
      );
      assert.equal(here.status, "here");
      await t.page.keyboard.press("Escape");
      await t.page.getByRole("button", { name: "Choose MVP" }).first().click();
      const picker = t.page.getByRole("dialog", { name: "MVP" });
      // The candidates are the server's list, never a list the app builds.
      assert.deepEqual(
        await picker.locator(".work-option strong").allTextContents(),
        ["Kim Lee", "Sam Ortiz", "Jo Park", "Alex Wu", "Dana Cruz"],
      );
      await picker.getByText("Kim Lee").click();
      await shot(t, "after-mvp");
      const mvp = await t.written(
        () => picker.getByRole("button", { name: "Save MVP" }).click(),
        (p) => p.action === "mvp-set",
      );
      assert.deepEqual([mvp.personId, mvp.expectedVersion], ["p1", null]);
      await t.page.getByText("MVP Kim Lee").waitFor();
      await t.context.close();
    }

    // Penalties on After: empty, rows, a held difference, the add sheet and the remove confirm.
    {
      const line = (id, personId, number, name, over = {}) => ({
        id,
        personId,
        number,
        name,
        period: "2",
        clock: "5:18",
        infraction: "Tripping",
        minutes: 2,
        class: "minor",
        source: "ca",
        removable: true,
        ...over,
      });
      const penaltiesOf = (extra) => ({
        status: "final",
        penalties: { league: false, rows: [], held: null, ...extra },
      });
      const settle = (s) =>
        (s.action = (route) =>
          route.fulfill({
            json: {
              saved: true,
              changed: true,
              current: null,
              revision: s.revision,
            },
          }));
      const empty = await open(size, (s) => {
        s.games = [game("g1", penaltiesOf({}))];
        settle(s);
      });
      await empty.page.goto(`${url("/g1")}&tab=after`);
      await empty.page.getByText("No penalties").waitFor();
      await empty.page
        .locator(".penalty-section")
        .evaluate((el) => el.scrollIntoView({ block: "start" }));
      await shot(empty, "penalties-empty");
      await empty.page.getByRole("button", { name: "Add penalty" }).click();
      const sheet = empty.page.getByRole("dialog", { name: "New penalty" });
      await sheet.waitFor();
      await sheet
        .getByRole("button", { name: "Add penalty", exact: true })
        .click();
      await shot(empty, "penalties-add-error");
      await empty.context.close();

      const early = await open(size, (s) => {
        s.games = [game("g1", { penalties: penaltiesOf({}).penalties })];
      });
      await early.page.goto(`${url("/g1")}&tab=after`);
      await early.page.getByText("No penalties").waitFor();
      assert.equal(
        await early.page.getByRole("button", { name: "Add penalty" }).count(),
        0,
        "no add before the game is final",
      );
      await early.context.close();

      const t = await open(size, (s) => {
        s.games = [
          game(
            "g1",
            penaltiesOf({
              rows: [
                line("ca:g1:a", "p1", "7", "Kim Lee"),
                line("ca:g1:b", "p3", "12", "Jo Park", {
                  class: "unknown",
                  infraction: "Roughing",
                  minutes: 5,
                }),
              ],
            }),
          ),
        ];
        settle(s);
      });
      await t.page.goto(`${url("/g1")}&tab=after`);
      await t.page.getByText("Tripping").waitFor();
      await t.page.getByText("Class unknown").waitFor();
      await t.page
        .locator(".penalty-section")
        .evaluate((el) => el.scrollIntoView({ block: "start" }));
      await shot(t, "penalties-rows");
      await t.page
        .getByRole("button", { name: "Remove", exact: true })
        .first()
        .click();
      await t.page.getByRole("dialog", { name: "Remove penalty" }).waitFor();
      await shot(t, "penalties-remove");
      const gone = await t.written(() =>
        t.page
          .getByRole("dialog", { name: "Remove penalty" })
          .getByRole("button", { name: "Remove", exact: true })
          .click(),
      );
      assert.equal(gone.action, "penalty-remove");
      await t.context.close();

      const held = await open(size, (s) => {
        s.games = [
          game(
            "g1",
            penaltiesOf({
              rows: [
                line("up:1", "p1", "7", "Kim Lee", {
                  source: "upload",
                  removable: false,
                }),
              ],
              held: {
                id: "r1",
                league: [
                  line("lg:1", "p1", "7", "Kim Lee", {
                    source: "league",
                    infraction: "Slashing",
                    removable: false,
                  }),
                ],
                mine: [
                  line("up:1", "p1", "7", "Kim Lee", {
                    source: "upload",
                    removable: false,
                  }),
                ],
              },
            }),
          ),
        ];
        settle(s);
      });
      await held.page.goto(`${url("/g1")}&tab=after`);
      await held.page.getByRole("button", { name: "Use league" }).waitFor();
      await held.page
        .locator(".penalty-section")
        .evaluate((el) => el.scrollIntoView({ block: "start" }));
      await shot(held, "penalties-held");
      const decided = await held.written(() =>
        held.page.getByRole("button", { name: "Use league" }).click(),
      );
      assert.equal(decided.action, "penalty-decide");
      await held.context.close();
    }

    // After, offline then back online: the receipt leaves After's content clear.
    {
      const t = await open(size);
      await t.page.goto(`${url("/g1")}&tab=after`);
      await row(t, "Kim Lee").waitFor();
      await t.context.setOffline(true);
      await row(t, "Kim Lee").click();
      await t.page
        .getByRole("dialog", { name: "Kim Lee" })
        .getByRole("button", { name: "Here", exact: true })
        .click();
      await t.page.keyboard.press("Escape");
      await t.page
        .getByText(/not saved/)
        .first()
        .waitFor();
      await t.context.setOffline(false);
      await t.page.locator(".toast").waitFor();
      await assertToastClear(t.page, `after ${size[0]}`);
      await t.context.close();
    }

    // Someone else got there first: a move offers Retry or Discard.
    {
      const t = await open(size, (s) => {
        const seen = lineupGame();
        s.games = [lineupGame()];
        s.games[0].roster = { ...s.games[0].roster, revision: 4 };
        s.shown.set("g1", seen);
      });
      await t.page.goto(`${url("/g1")}&tab=lineup`);
      await row(t, "Alex Wu").click();
      const first = await t.written(
        () =>
          t.page
            .getByRole("dialog", { name: "#88 Alex Wu" })
            .getByLabel("Slot")
            .selectOption("P1R"),
        (p) => p.action === "roster-move",
      );
      assert.equal(first.expectedRevision, 3);
      await t.page.locator(".conflict-line").waitFor();
      await t.page.getByRole("button", { name: "Review" }).click();
      await t.page
        .getByRole("dialog")
        .getByText("Sam changed the lineup")
        .waitFor();
      await t.page.getByText("You moved Alex Wu to Pair 1").waitFor();
      await noOverflow(t, "move conflict");
      await shot(t, "move-conflict");
      const retried = await t.written(
        () => t.page.getByRole("button", { name: "Retry" }).click(),
        (p) => p.action === "roster-move",
      );
      assert.equal(retried.expectedRevision, 4);
      await t.page.locator(".conflict-line").waitFor({ state: "detached" });
      assert.equal(t.server.games[0].roster.revision, 5);
      await t.context.close();
    }

    // An answer someone else changed: taps while it is held join the same
    // review, and Replace sends the latest one on their version.
    {
      const t = await open(size, (s) => {
        const seen = lineupGame();
        s.games = [lineupGame()];
        s.games[0].answers = s.games[0].answers.map((a) =>
          a.personId === "p7"
            ? { ...a, status: "in", by: "Sam", version: 1 }
            : a,
        );
        s.shown.set("g1", seen);
      });
      await t.page.goto(`${url("/g1")}&tab=lineup`);
      await t.page.getByText(/^Out · 1/).click();
      await row(t, "Max Hill").click();
      const sheet = t.page.getByRole("dialog", { name: "#4 Max Hill" });
      await t.written(
        () => sheet.getByRole("button", { name: "Maybe", exact: true }).click(),
        (p) => p.action === "availability-for",
      );
      await t.page.locator(".conflict-line").waitFor();
      const before = t.writes.length;
      await sheet.getByRole("button", { name: "Out", exact: true }).click();
      await sheet
        .getByRole("button", { name: "Out", exact: true })
        .and(t.page.locator("[aria-pressed=true]"))
        .waitFor();
      await t.page.keyboard.press("Escape");
      await t.page.getByRole("button", { name: "Review" }).click();
      await t.page.getByText("Sam answered In").waitFor();
      await t.page.getByText("You answered out").waitFor();
      assert.equal(t.writes.length, before, "a held row sends nothing more");
      await noOverflow(t, "answer conflict");
      await shot(t, "answer-conflict");
      const replaced = await t.written(
        () => t.page.getByRole("button", { name: "Replace" }).click(),
        (p) => p.action === "availability-for",
      );
      assert.deepEqual([replaced.status, replaced.expectedVersion], ["out", 1]);
      await t.page.locator(".conflict-line").waitFor({ state: "detached" });
      await t.context.close();
    }

    // The MVP someone else chose: Keep leaves theirs.
    {
      const t = await open(size, (s) => {
        const seen = lineupGame();
        s.games = [
          lineupGame({
            mvp: {
              personId: "p3",
              by: "Sam",
              byId: "dp2",
              at: now,
              version: 0,
            },
          }),
        ];
        s.shown.set("g1", seen);
      });
      await t.page.goto(`${url("/g1")}&tab=after`);
      await t.page.getByRole("button", { name: "Choose MVP" }).first().click();
      const picker = t.page.getByRole("dialog", { name: "MVP" });
      await picker.getByText("Kim Lee").click();
      await t.written(
        () => picker.getByRole("button", { name: "Save MVP" }).click(),
        (p) => p.action === "mvp-set",
      );
      await t.page.locator(".conflict-line").waitFor();
      await t.page.getByRole("button", { name: "Review" }).click();
      await t.page.getByText("Sam chose Jo Park").waitFor();
      await t.page.getByText("You chose Kim Lee").waitFor();
      await shot(t, "mvp-conflict");
      const before = t.writes.length;
      await t.page.getByRole("button", { name: "Keep" }).click();
      await t.page.locator(".conflict-line").waitFor({ state: "detached" });
      assert.equal(t.writes.length, before);
      assert.equal(t.server.games[0].mvp.personId, "p3");
      await t.context.close();
    }

    // Add game from the list: the empty form, a refused time, then the saved game.
    {
      const t = await open(size, (s) => {
        s.games = [];
        s.action = (route, payload) => {
          if (payload.action === "game-add" && payload.time === "02:30")
            return route.fulfill({
              status: 400,
              json: {
                error: "2:30 AM does not exist on that day.",
                code: "bad-input",
                field: "time",
              },
            });
        };
      });
      await t.page.goto(url());
      await t.page.getByText("No upcoming games.").waitFor();
      await t.page.getByRole("button", { name: "Add game" }).click();
      const dialog = t.page.getByRole("dialog", { name: "New game" });
      await dialog.getByLabel("Team name").waitFor();
      assert.equal(
        await dialog.getByLabel("Team", { exact: true }).count(),
        0,
        "one team has nothing to choose",
      );
      await noOverflow(t, "add game");
      await shot(t, "add-game-empty");
      await dialog.getByLabel("Team name").fill("Hawks");
      await dialog.getByLabel("Date").fill("2027-03-14");
      await dialog.getByLabel("Time").fill("02:30");
      await dialog.getByLabel("Rink").fill("Rink 1");
      const refused = await t.written(() =>
        dialog.getByRole("button", { name: "Add game" }).click(),
      );
      assert.equal(refused.time, "02:30");
      await dialog.getByText("2:30 AM does not exist on that day.").waitFor();
      await shot(t, "add-game-error");
      t.server.action = null;
      await dialog.getByLabel("Time").fill("19:00");
      const added = await t.written(() =>
        dialog.getByRole("button", { name: "Add game" }).click(),
      );
      assert.deepEqual(
        {
          action: added.action,
          teamId: added.teamId,
          kind: added.kind,
          opponent: added.opponent,
          date: added.date,
          time: added.time,
          rink: added.rink,
        },
        {
          action: "game-add",
          teamId: "t1",
          kind: "scrimmage",
          opponent: "Hawks",
          date: "2027-03-14",
          time: "19:00",
          rink: "Rink 1",
        },
      );
      assert.ok(added.opId, "an add carries its op id");
      await t.page
        .getByRole("heading", { name: "Blue Team vs Hawks" })
        .waitFor();
      await t.context.close();
    }

    // Edit, Cancel and Restore from the game's Options.
    {
      const t = await open(size);
      await t.page.goto(url("/g1"));
      await t.page.getByRole("button", { name: "Options" }).click();
      await t.page.getByRole("button", { name: "Edit game" }).click();
      const edit = t.page.getByRole("dialog", { name: "Edit game" });
      await edit.getByLabel("Time").fill("19:15");
      await shot(t, "edit-game");
      const edited = await t.written(() =>
        edit.getByRole("button", { name: "Save" }).click(),
      );
      assert.deepEqual(
        { action: edited.action, gameId: edited.gameId, time: edited.time },
        { action: "game-edit", gameId: "g1", time: "19:15" },
      );
      assert.equal(edited.rink, undefined, "only what changed is sent");
      await edit.waitFor({ state: "detached" });

      await t.page.getByRole("button", { name: "Options" }).click();
      await t.page.getByRole("button", { name: "Cancel game" }).click();
      const confirm = t.page.getByRole("dialog", {
        name: "Cancel Blue Team vs Wolves?",
      });
      assert.equal(
        await confirm.locator("p").count(),
        0,
        "title and buttons only",
      );
      await shot(t, "cancel-confirm");
      const cancelled = await t.written(() =>
        confirm.getByRole("button", { name: "Cancel game" }).click(),
      );
      assert.equal(cancelled.action, "game-cancel");
      await t.page.getByText("Cancelled.").waitFor();
      await shot(t, "cancelled-restore");
      await t.page.getByRole("button", { name: "Restore game" }).click();
      const restoring = t.page.getByRole("dialog", { name: /^Restore / });
      const restored = await t.written(() =>
        restoring.getByRole("button", { name: "Restore game" }).click(),
      );
      assert.equal(restored.action, "game-restore");
      await t.page.getByText("Cancelled.").waitFor({ state: "detached" });
      await t.context.close();
    }

    // A called-off game can be restored from the list.
    {
      const t = await open(size, (s) => {
        s.games = [
          game("g1", { status: "cancelled" }),
          game("g2", { startsAt: now + 3 * 3600 }),
          game("g3", { startsAt: now + 5 * 3600 }),
          game("g4", {
            status: "cancelled",
            source: "league",
            restorable: false,
            startsAt: now + 26 * 3600,
          }),
        ];
      });
      await t.page.goto(`${url()}&pick=1`);
      await t.page.getByRole("heading", { name: "Called off" }).waitFor();
      await t.page
        .locator(".called-off .badge", { hasText: "Cancelled" })
        .first()
        .waitFor();
      await noOverflow(t, "called off");
      await shot(t, "chooser-called-off");
      assert.equal(
        await t.page
          .getByRole("button", { name: "Restore", exact: true })
          .count(),
        1,
        "a game the league cancelled is not offered for restore",
      );
      const back = await t.written(() =>
        t.page.getByRole("button", { name: "Restore", exact: true }).click(),
      );
      assert.deepEqual([back.action, back.gameId], ["game-restore", "g1"]);
      await t.page
        .getByRole("button", { name: "Restore", exact: true })
        .waitFor({ state: "detached" });
      await t.context.close();
    }

    // Nudge says how many people get a message.
    {
      const t = await open(size);
      await t.page.goto(
        `${origin}/apps/gameday/g1?tab=lineup&guild=${guildId}`,
      );
      await t.page.getByRole("button", { name: /^No reply/ }).click();
      const nudge = t.page.getByRole("button", { name: "Nudge 2 players" });
      await nudge.waitFor();
      await noOverflow(t, "nudge");
      await shot(t, "nudge");
      const sent = await t.written(() => nudge.click());
      assert.deepEqual([sent.action, sent.gameId], ["game-nudge", "g1"]);
      await t.page.getByText("Nudged 2 players").waitFor();
      await t.context.close();
    }
    // Quiet hours leave no time: the toast says so.
    {
      const t = await open(size, (s) => (s.quiet = true));
      await t.page.goto(
        `${origin}/apps/gameday/g1?tab=lineup&guild=${guildId}`,
      );
      await t.page.getByRole("button", { name: /^No reply/ }).click();
      await t.written(() =>
        t.page.getByRole("button", { name: "Nudge 2 players" }).click(),
      );
      await t.page.getByText("Too late to nudge").waitFor();
      await shot(t, "nudge-quiet");
      await t.context.close();
    }
    // A plain nudge target count leaves out the sender, and nothing shows when nobody is left.
    {
      const t = await open(
        size,
        (s) => (s.games = [game("g1", { nudgeable: [] })]),
      );
      await t.page.goto(
        `${origin}/apps/gameday/g1?tab=lineup&guild=${guildId}`,
      );
      await t.page.getByRole("button", { name: /^No reply/ }).click();
      assert.equal(
        await t.page.getByRole("button", { name: /^Nudge/ }).count(),
        0,
      );
      await t.context.close();
    }

    // A refused change with more behind it: Discard drops only the held one.
    {
      const t = await open(size, (s) => {
        s.action = (route, payload) => {
          if (payload.personId === "p1")
            return route.fulfill({
              status: 403,
              json: { error: "Not allowed.", code: "not-captain" },
            });
        };
      });
      await t.page.goto(url("/g1"));
      await row(t, "Kim Lee").click();
      await t.page
        .locator(".player-row", { hasText: "Kim Lee" })
        .locator(".badge", { hasText: "Not saved" })
        .waitFor();
      await row(t, "Jo Park").click();
      await t.page.getByRole("button", { name: "Discard" }).click();
      const jo = await t.written(
        () =>
          t.page
            .getByRole("button", { name: "Discard the held change" })
            .click(),
        (p) => p.personId === "p3",
      );
      assert.equal(jo.status, "late");
      await t.page.getByText("Saving…").waitFor({ state: "detached" });
      assert.equal(t.server.attendance.get("p3").status, "late");
      assert.equal(t.server.attendance.has("p1"), false);
      await t.context.close();
    }
  }
} finally {
  await browser.close();
}
if (failures.length) throw new Error(failures.join("\n"));
console.log("Game Day browser check passed.");
