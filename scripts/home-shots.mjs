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
import { at, scene } from "./docs-shots/player-club.mjs";

// The Rally scenes only need their setup, not the guide shots they open with.
process.env.DOCS_MORE_ONLY = "1";
delete process.env.DOCS_SHOTS_ONLY;

const out = new URL("../public/home/", import.meta.url);
const only = process.env.HOME_SHOTS_ONLY;
const wanted = (app) => !only || only === app;

/** The teams' faces, as the home page draws them. */
const faces = new Map();
for (const team of ["ice-owls", "northshore", "fog-hawks", "wolves"])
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

async function save(page, name) {
  await settle(page);
  if (
    (await page.getByText("Something went wrong").count()) ||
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
    (s, g) => {
      const filled = g.roster.slots.filter(({ slot }) => slot !== "G1");
      g.roster.slots = filled;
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
      await page
        .locator(".ui-iced, .tactical-rink")
        .or(page.getByText("Line 2"))
        .first()
        .waitFor();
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
      await page.getByRole("button", { name: /^Mark \d+ here$/ }).waitFor();
    },
  );
  await shot(
    "wrap",
    (s, g) => {
      rally.finished(s, g);
      standIn([g, s]);
      g.mvp = { personId: "p3", name: "Shoresy", version: 1 };
    },
    async ({ page, go }) => {
      await go("/g1", "after");
      await page.getByText("Shoresy is MVP").waitFor();
    },
  );
  await h.browser.close();
}

async function strideShots(browser) {
  const early = at("2026-12-17", "17:45");
  const open = (name, path) =>
    scene(
      browser,
      "phone",
      [name],
      path,
      { now: early, quiet: true, beforeOpen: logos },
      async (page) => {
        await page.waitForLoadState("networkidle");
        await save(page, `stride-${name}`);
      },
    );
  await open("next", "");
  await open("calendar", "/schedule");
  await open("profile", "/profile");
}

/** One signed-in staff page of Grind or the Front Office. */
async function staff(browser, name, path, role, act, kind = "phone") {
  const context = await browser.newContext({
    ...contextOptions(kind),
    deviceScaleFactor: 2,
  });
  try {
    await context.clock.install({ time: pinnedMs });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    await installAdmin(page, origin, role);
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
    await page.getByRole("button", { name: "Hollow", exact: true }).click();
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
    await open("sync", "/sync-history", (page) =>
      page.getByText("Incomplete league data").first().waitFor(),
    );
    await open("messages", "/teams?part=messages");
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
