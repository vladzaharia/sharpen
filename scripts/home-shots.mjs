// The app pictures of the public home page (public/home), taken from the real
// apps with the stand-in club of the guide pictures and its cast.
// Usage: SHARPEN_PREVIEW_URL=http://127.0.0.1:<port> npm run home:shots
// HOME_SHOTS_ONLY=<app> takes one app: rally, stride, grind or office.
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { chromium } from "./browsers.mjs";
import { installAdmin, shift } from "./docs-shots/admin-mock.mjs";
import {
  contextOptions,
  guildId,
  origin,
  pinnedMs,
  settle,
} from "./docs-shots/common.mjs";
import * as rally from "./docs-shots/gameday.mjs";
import { early, installStride } from "./docs-shots/home-club.mjs";
import { staffOf } from "./docs-shots/home-office.mjs";
import { kim, scene } from "./docs-shots/player-club.mjs";

// The Rally scenes only need their setup, not the guide shots they open with.
process.env.DOCS_MORE_ONLY = "1";
delete process.env.DOCS_SHOTS_ONLY;

const out = new URL("../public/home/", import.meta.url);
const only = process.env.HOME_SHOTS_ONLY;
const wanted = (app) => !only || only === app;

/** The teams' faces, as the home page draws them. */
const faces = new Map();
for (const team of [
  "ice-owls",
  "barn-owls",
  "northshore",
  "fog-hawks",
  "wolves",
])
  faces.set(
    team,
    await sharp(
      fileURLToPath(
        new URL(`../web/site/home/art/${team}.svg`, import.meta.url),
      ),
      { density: 300 },
    )
      .resize(192, 192, { fit: "contain", background: "#0000" })
      .png()
      .toBuffer(),
  );
const logos = (page) =>
  page.route(`${origin}/team-logos/**`, (route) => {
    const name = new URL(route.request().url()).pathname
      .split("/")
      .pop()
      .replace(".png", "");
    const body = faces.get(name);
    return body
      ? route.fulfill({ body, contentType: "image/png" })
      : route.fallback();
  });

/** A picture lasts longer than its day: it keeps the weekday and loses the date. */
const undated = (page) =>
  page.evaluate(() => {
    const days = "Sun|Mon|Tue|Wed|Thu|Fri|Sat";
    const months = "Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec";
    const names = days.split("|");
    const year = new Date().getFullYear();
    const texts = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    const found = [];
    while (texts.nextNode()) found.push(texts.currentNode);
    for (const text of found) {
      const said = text.data
        .replace(new RegExp(`\\b(${days}) (${months}) \\d+\\b`, "g"), "$1")
        .replace(
          new RegExp(`\\b(${months}) \\d+\\b`, "g"),
          (date) => names[new Date(`${date}, ${year}`).getDay()],
        )
        .replace(new RegExp(`\\b(${days}) \\d{1,2}(?![\\d:])`, "g"), "$1")
        .replace(/^(Winter|Spring|Summer|Fall) \d{4}$/, "$1")
        .replace(
          /^(January|February|March|April|May|June|July|August|September|October|November|December)$/,
          "Calendar",
        );
      if (said !== text.data) text.data = said;
      // A day of its own: the weekday takes the place of the number.
      if (!/^\d{1,2}$/.test(text.data.trim())) continue;
      const number = text.parentElement;
      const weekday = [
        ...number.childNodes,
        ...(number.parentElement?.childNodes ?? []),
      ].find(
        (other) => other !== number && names.includes(other.textContent.trim()),
      );
      if (!weekday) continue;
      text.data = weekday.textContent.trim();
      weekday.textContent = "";
      // Three letters where two digits stood.
      const size = Number.parseFloat(getComputedStyle(number).fontSize);
      if (size > 28) number.style.fontSize = `${size * 0.62}px`;
    }
  });

async function save(page, name) {
  await settle(page);
  await undated(page);
  if (
    (await page.getByText("This page broke").count()) ||
    (await page.locator(".failure, .notice--error").count())
  )
    throw new Error(`${name}: the page shows an error`);
  const phone = page.viewportSize().width < 800;
  const png = await page.screenshot({
    type: "png",
    scale: "device",
    animations: "disabled",
  });
  await sharp(png)
    .resize(phone ? 780 : 2160, phone ? 1688 : 1350)
    .webp({ quality: 82, effort: 6 })
    .toFile(fileURLToPath(new URL(`${name}.webp`, out)));
  console.log(`${name}.webp`);
}

/** The stand-in goalie took the net after Goldberg said no. */
function standIn(value, seen = new Set()) {
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  if (value.id === "p12" || value.personId === "p12") {
    if ("name" in value) value.name = "Gaffney";
    for (const key of ["number", "numeral"])
      if (key in value) value[key] = typeof value[key] === "number" ? 6 : "6";
  }
  for (const next of value instanceof Map
    ? value.values()
    : Object.values(value))
    standIn(next, seen);
}

/** The C and the A, on everyone the club gave one. */
const LETTERS = { p1: "captain", p7: "alternate", p8: "alternate" };
function letters(value, seen = new Set()) {
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  const id = value.personId ?? value.id;
  if (LETTERS[id] && "name" in value) value.mark = LETTERS[id];
  for (const next of value instanceof Map
    ? value.values()
    : Object.values(value))
    letters(next, seen);
}

/** The five of the final score, as the league's sheet lists them. */
const goals = [
  [1, "05:12", "Hollander", "24", "Shoresy", "Dolo"],
  [1, "15:40", "Shoresy", "69", "Hollander"],
  [2, "03:55", "Moreau", "18", "Germaine"],
  [3, "02:18", "Shoresy", "69", "Hollander", "Dunlop"],
  [3, "13:07", "Dunlop", "7", "Hitch"],
].map(([period, time, scorer, numeral, ...assists]) => ({
  period,
  time,
  scorer,
  numeral,
  assists,
}));

async function rallyShots() {
  await rally.run(["phone"]);
  const { h } = rally.shared;
  const clear = (s, g) => {
    g.announcements = [];
    g.events = [];
    g.opponentLogo = "/team-logos/northshore.png";
  };
  const shot = (name, prepare, show) =>
    rally.scene(
      ["phone"],
      [name],
      (s, g, kind) => {
        clear(s, g);
        letters([rally.people, g, s]);
        prepare(s, g, kind);
      },
      async (t) => {
        await logos(t.page);
        await show(t);
        await save(t.page, `rally-${name}`);
      },
    );
  await shot(
    "lineup",
    (_s, g) => {
      const filled = g.roster.slots.filter(({ slot }) => slot !== "G1");
      g.roster.slots = g.roster.slots.map((seat) =>
        seat.slot === "G1" ? { ...seat, personId: null } : seat,
      );
      g.roster.published = {
        ...g.roster.published,
        slots: filled.map(({ slot, personId }) => ({ slot, personId })),
        open: ["G1"],
      };
      Object.assign(
        g.answers.find((a) => a.personId === "p12"),
        { status: "out" },
      );
    },
    async ({ page, go }) => {
      await go("/g1", "lineup");
      await page.getByRole("button", { name: "Find goalie" }).waitFor();
    },
  );
  await shot(
    "roll",
    (s, g) => {
      standIn([rally.people, g, s]);
      rally.mark(s, ["p1", "p2", "p3", "p4", "p5", "p7"]);
      Object.assign(s.attendance.get("p3"), {
        status: "late",
        at: s.games[0].startsAt + 900,
      });
    },
    async ({ page, go }) => {
      await go("/g1", "roll");
      // At this size the row below the buttons is out of the picture, not cut.
      await page.setViewportSize({ width: 375, height: 812 });
      await page.getByRole("button", { name: /^Mark \d+ here$/ }).waitFor();
    },
  );
  await shot(
    "wrap",
    (s, g) => {
      rally.finished(s, g);
      standIn([g, s]);
      g.mvp = { personId: "p3", name: "Shoresy", version: 1 };
      g.goalRows = goals;
      g.against = [
        { period: 1, time: "11:20", after: 1 },
        { period: 2, time: "14:02", after: 3 },
        { period: 3, time: "06:31", after: 4 },
      ];
    },
    async ({ page, go }) => {
      await go("/g1", "after");
      await page.getByText("Shoresy is MVP").waitFor();
    },
  );
  await h.browser.close();
}

async function strideShots(browser) {
  const open = (name, path, search) =>
    scene(
      browser,
      "phone",
      [name],
      path,
      {
        now: early,
        search,
        // The phone app knows when to leave; the team's training is on, Hone+ is not.
        trips: "game",
        me: { teams: kim.teams.map((team) => ({ ...team, hone: "training" })) },
        beforeOpen: async (page) => {
          await logos(page);
          await installStride(page);
        },
      },
      async (page) => {
        await page.waitForLoadState("networkidle");
        await save(page, `stride-${name}`);
      },
    );
  await open("next", "");
  await open("calendar", "/schedule", "&mode=all");
  await open("profile", "/profile");
}

/** One signed-in staff page of Grind or the Front Office. */
async function staff(browser, name, path, role, act, kind = "phone") {
  const context = await browser.newContext({
    ...contextOptions(kind),
    deviceScaleFactor: 2,
    colorScheme: "dark",
  });
  try {
    await context.clock.install({ time: pinnedMs });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    await installAdmin(
      page,
      origin,
      role,
      staffOf(
        role === "sharpener"
          ? { name: "Hans", number: "12" }
          : { name: "Nat", number: "61" },
      ),
    );
    await logos(page);
    const url = new URL(path, origin);
    url.searchParams.set("guild", guildId);
    await page.goto(url.href, { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle");
    await act?.(page);
    await save(page, name);
  } finally {
    await context.close();
  }
}

async function grindShots(browser) {
  const open = (name, act) =>
    staff(browser, `grind-${name}`, "/apps/sharpening", "sharpener", act);
  await open("bench");
  await open("pair", async (page) => {
    await page
      .getByRole("button", { name: "Change hollow", exact: true })
      .click();
    await page.getByRole("dialog").waitFor();
  });
  for (const pair of shift.reservations)
    pair.completed_at ??= pinnedMs - 3 * 60_000;
  for (const pair of shift.reservations) pair.outcome ??= "sharpened";
  await open("done");
}

async function officeShots(browser) {
  for (const [suffix, kind] of [
    ["", "desktop"],
    ["-phone", "phone"],
  ]) {
    const open = (name, path, act) =>
      staff(
        browser,
        `office-${name}${suffix}`,
        path,
        "administrator",
        act,
        kind,
      );
    await open("home", "/dashboard");
    await open("sync", "/sync-history", async (page) => {
      await page.getByRole("button", { name: "Barn Owls" }).first().click();
      await page.getByRole("list", { name: "Attempts" }).waitFor();
    });
    await open("messages", "/settings/teams?part=messages");
  }
}

await fs.mkdir(out, { recursive: true });
if (wanted("rally")) await rallyShots();
const browser = await chromium.launch({ headless: true });
try {
  if (wanted("stride")) await strideShots(browser);
  if (wanted("grind")) await grindShots(browser);
  if (wanted("office")) await officeShots(browser);
} finally {
  await browser.close();
}
// The Rally harness holds a browser of its own once it is imported.
await (await import("./gameday-harness.mjs")).browser.close();
