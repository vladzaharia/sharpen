import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright";
import { administrator, staffProfile } from "./staff-fixture.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-rules-review";
const fixture = JSON.parse(
  await fs.readFile(
    new URL("../test/fixtures/dashboard.json", import.meta.url),
    "utf8",
  ),
);
fixture.panels ??= [];
const guild = "100000000000000002";
const server = { id: guild, name: "North Shore" };
const enabledModules = ["team", "sharpening", "stick-puck"];
await fs.mkdir(output, { recursive: true });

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
const view = {
  sets: [
    {
      id: "set1",
      authority: "league",
      title: "League guidelines",
      state: "draft",
      revision_label: "2026",
    },
  ],
  league: {
    id: "set1",
    title: "League guidelines",
    state: "draft",
    revision_label: "2026",
    version: 0,
  },
  usah: { id: "set2", title: "USA Hockey" },
  groups: [
    {
      id: "set1",
      title: "League guidelines",
      url: "https://example.test/league.pdf",
      federation: "USA Hockey",
    },
    {
      id: "set2",
      title: "USA Hockey rules",
      federation: "USA Hockey",
      url: "https://example.test/usah.pdf",
    },
  ],
  topics: ["captains", "penalties", "suspensions"],
  entries: [
    entry(
      "league",
      "captains",
      "captains",
      "Captains",
      "Each team names one Captain and up to two Alternates.",
    ),
    entry(
      "league",
      "penalty-lengths",
      "penalties",
      "Penalty lengths",
      "A minor is 2 minutes, a major 5 and a misconduct 10.",
      { edited: true },
    ),
    entry(
      "league",
      "three-penalty",
      "suspensions",
      "Three penalties",
      "A third penalty of the same kind in a season sits a game.",
      { league_decides: 1 },
    ),
    entry(
      "usah",
      "usah-penalties",
      "penalties",
      "Misconduct",
      "A misconduct ends with the penalty time served.",
    ),
  ],
  values: [],
  canEdit: true,
  canBind: true,
  fileChanged: true,
  csrf: fixture.csrf,
};

const browser = await chromium.launch({ headless: true });
try {
  for (const [size, width, height] of [
    ["phone", 390, 844],
    ["tablet", 820, 1180],
    ["desktop", 1280, 900],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      reducedMotion: "reduce",
      hasTouch: width <= 850,
    });
    const page = await context.newPage();
    const failures = [];
    page.on("pageerror", (error) => failures.push(error.message));
    const actor = {
      id: "100000000000000010",
      name: "Vlad",
      admin: true,
      manager: true,
      canSwitchModules: true,
    };
    const access = {
      tier: "administrator",
      administrator: true,
      manager: true,
      sharpener: true,
      organizer: true,
      captain: false,
      alternate: false,
    };
    const listed = { servers: [{ ...server, ...administrator }] };
    await page.route(`${origin}/api/profile?*`, (r) =>
      staffProfile(r, enabledModules),
    );
    await page.route(`${origin}/api/servers`, (r) =>
      r.fulfill({ json: listed }),
    );
    await page.route(`${origin}/api/profile-servers`, (r) =>
      r.fulfill({ json: listed }),
    );
    await page.route(`${origin}/api/dashboard**`, (r) =>
      r.fulfill({ json: { ...fixture, enabledModules } }),
    );
    await page.route(`${origin}/api/settings**`, (r) =>
      r.fulfill({
        json: { ...fixture, scope: "manager", access, actor, enabledModules },
      }),
    );
    await page.route(`${origin}/api/team/overview**`, (r) =>
      r.fulfill({
        json: { manager: true, players: true, games: true, teams: [] },
      }),
    );
    await page.route(`${origin}/api/team/rules**`, (r) =>
      r.fulfill({ json: view }),
    );
    const shot = async (name) => {
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `${size}: ${name} wider than the viewport`,
      );
      await page.screenshot({
        path: `${output}/rules-${size}-${name}.png`,
        fullPage: true,
      });
    };
    await page.goto(`${origin}/rules?guild=${guild}`);
    await page
      .getByRole("heading", { name: "USA Hockey", level: 2, exact: true })
      .waitFor();
    assert.equal(await page.locator(".rule-library h2").count(), 1);
    assert.deepEqual(await page.locator(".rule-library h3").allTextContents(), [
      "League guidelines",
      "USA Hockey rules",
    ]);
    await page
      .locator(".rule-book")
      .first()
      .locator("summary")
      .filter({ hasText: "Penalties" })
      .click();
    await page.getByText("Penalty lengths").first().waitFor();
    assert.equal(
      (await page.getByText("Edited", { exact: true }).count()) > 0,
      true,
    );
    assert.equal(
      (await page.getByText("League decides", { exact: true }).count()) > 0,
      true,
    );
    await shot("list");
    await page
      .getByRole("searchbox", { name: "Search rules", exact: true })
      .fill("captain");
    await page
      .getByText("Penalty lengths")
      .first()
      .waitFor({ state: "hidden" });
    assert.equal((await page.getByText("Captains").count()) > 0, true);
    await shot("search");
    await page
      .getByRole("searchbox", { name: "Search rules", exact: true })
      .fill("zzzz");
    await page.getByText("No rules found.").waitFor();
    await shot("empty");
    await page.getByRole("button", { name: "Clear" }).first().click();
    await page
      .locator(".rule-book")
      .first()
      .locator("summary")
      .filter({ hasText: "Penalties" })
      .click();
    await page.getByText("Penalty lengths").first().waitFor();
    await page.getByRole("button", { name: /^Edit/ }).first().click();
    await page.getByRole("dialog").waitFor();
    await shot("edit");
    await page.keyboard.press("Escape");
    assert.deepEqual(failures, [], `${size}: page errors`);
    await context.close();
  }
} finally {
  await browser.close();
}
