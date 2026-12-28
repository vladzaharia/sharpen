import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { assertLayerFits } from "./browser-media.mjs";
import { chromium } from "./browsers.mjs";
import { officeRead } from "./office-home-fixture.mjs";
import { assertTapTargets } from "./office-navigation.mjs";
import { asSaid } from "./said.mjs";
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
  guildId: guild,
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
    source_url: "https://example.test/league.pdf",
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
      {
        edited: true,
        related: [
          {
            label: "League rule",
            title: "Local penalties",
            url: "https://example.test/local.pdf#page=3",
          },
        ],
      },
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
      name: "Bombay",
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
    const grants = { ...administrator };
    const listed = { servers: [{ ...server, ...grants }] };
    await page.route(`${origin}/api/profile?*`, (r) =>
      staffProfile(r, enabledModules, grants),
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
    await page.route(`${origin}/api/settings**`, (r) => {
      // The menu reads the home's totals and the sync history from the same address.
      const read = officeRead(
        new URL(r.request().url()).searchParams,
        fixture,
        enabledModules,
      );
      return r.fulfill({
        json: read ?? {
          ...fixture,
          scope: "manager",
          access,
          actor,
          enabledModules,
        },
      });
    });
    await page.route(`${origin}/api/team/overview**`, (r) =>
      r.fulfill({
        json: { manager: true, players: true, games: true, teams: [] },
      }),
    );

    // Registered after the overview, whose pattern it also matches.
    await page.route(`${origin}/api/team/overview-games?*`, (r) =>
      r.fulfill({ json: { teams: [], games: [], last: [] } }),
    );

    const state = structuredClone(view);
    const writes = [];
    let refuseSave = true;
    let published;
    let hold;
    await page.route(`${origin}/api/team/rules**`, (r) => {
      const selected = new URL(r.request().url()).searchParams.get("set");
      if (selected === "removed")
        return r.fulfill({
          status: 404,
          json: { error: "Rule set not found." },
        });
      const current = selected === "draft-2" ? state : (published ?? state);
      return r.fulfill({ json: { ...current, sets: state.sets } });
    });
    await page.route(`${origin}/api/team/action**`, async (r) => {
      await hold;
      const body = r.request().postDataJSON();
      writes.push(body);
      const rule = state.entries.find(
        (row) => row.rule_set_id === body.setId && row.key === body.key,
      );
      if (body.action === "rule-entry-save" && rule) {
        if (refuseSave) {
          refuseSave = false;
          return r.fulfill({
            status: 400,
            json: { error: "Text is 1 to 300 characters.", field: "body" },
          });
        }
        Object.assign(rule, {
          body: body.body,
          edited: true,
          version: rule.version + 1,
        });
      } else if (body.action === "rule-entry-restore" && rule) {
        Object.assign(rule, {
          body: rule.seed_body,
          edited: false,
          version: rule.version + 1,
        });
      } else if (body.action === "rule-set-publish") {
        state.league.state = state.sets[0].state = "published";
        state.fileChanged = false;
        state.league.version++;
      } else if (body.action === "rule-set-copy") {
        published = structuredClone(state);
        const id = "draft-2";
        state.league = {
          ...state.league,
          id,
          state: "draft",
          revision_label: body.revisionLabel,
          version: 0,
        };
        state.sets.push({ ...state.league, authority: "league" });
        state.groups[0].id = id;
        for (const rule of state.entries)
          if (rule.rule_set_id === body.setId) {
            rule.rule_set_id = id;
            rule.version = 0;
          }
        return r.fulfill({ json: { saved: true, setId: id } });
      } else
        return r.fulfill({ status: 400, json: { error: "Unexpected action" } });
      return r.fulfill({ json: { saved: true } });
    });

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
        fullPage:
          !(await page.getByRole("dialog").count()) && !name.endsWith("large"),
      });
    };
    const table = page.locator(".office-rules-page__table");
    const row = (title) =>
      table.locator("tbody tr").filter({ hasText: new RegExp(`^${title}`) });
    const books = page.locator(".office-rules-page__books");
    const search = page.getByRole("searchbox", {
      name: "Find a rule",
      exact: true,
    });
    const button = (name, root = page) =>
      root.getByRole("button", { name, exact: true });
    const dialog = (name) =>
      page.getByRole("dialog", { name, exact: true }).last();
    // A rule opens beside the table, or over it where there is no room.
    const pane = page.locator(".office-rule-editor");
    // Below 68.75em it is a sheet; from there it stands against the right edge, under the header.
    const assertPane = async (label) => {
      if (
        await page.evaluate(() => !matchMedia("(min-width: 68.75em)").matches)
      )
        return assertLayerFits(pane, label);
      const box = await pane.boundingBox();
      const header = await page.getByRole("banner").boundingBox();
      const view = page.viewportSize();
      assert.ok(
        box.x > 0 &&
          Math.abs(box.x + box.width - view.width) <= 1 &&
          box.y >= header.y + header.height - 1 &&
          box.y + box.height <= view.height + 1 &&
          (await pane.evaluate(
            (node) => node.scrollWidth <= node.clientWidth + 1,
          )),
        `${size}: ${label} ${JSON.stringify({ box, header, view })}`,
      );
    };
    const version = page.locator(".office-rules-page__version");
    const versions = page.locator(".office-rules-page__versions button");

    await page.goto(`${origin}/rules?guild=${guild}`);
    await row("Penalty lengths").waitFor();
    await assertTapTargets(page.getByRole("link", { name: "Open file" }));
    for (const name of ["League guidelines", "USA Hockey rules"])
      await books.getByText(name, { exact: true }).waitFor();
    // A first draft replaces nothing, so nothing in it is marked as changed.
    await page.getByText("Draft 2026", { exact: true }).waitFor();
    assert.equal(await table.locator("em").count(), 0);
    await shot("list");

    await button("All topics").click();
    await page.getByRole("menuitem", { name: "Penalties" }).click();
    await row("Captains").waitFor({ state: "hidden" });
    await row("Penalty lengths").waitFor();
    await books.getByRole("radio", { name: "USA Hockey rules" }).check();
    await row("Misconduct").waitFor();
    await books.getByRole("radio", { name: "League guidelines" }).check();
    await shot("topic");
    await button("Penalties").click();
    await page.getByRole("menuitem", { name: "All topics" }).click();
    await search.fill("captain");
    await row("Penalty lengths").waitFor({ state: "hidden" });
    await row("Captains").waitFor();
    await shot("search");
    // A search covers both books.
    await search.fill("misconduct");
    await row("Penalty lengths").waitFor();
    await button("1 rule in USA Hockey rules").click();
    await row("Misconduct").waitFor();
    await books.getByRole("radio", { name: "League guidelines" }).check();
    await search.fill("zzzz");
    await page.getByText(/^No rules found/).waitFor();
    await shot("empty");
    await button("Clear").first().click();

    await row("Penalty lengths").press("Enter");
    await pane.waitFor();
    await assertPane("Edit rule");
    await pane.getByRole("checkbox").waitFor();
    await shot("edit");
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await pane.getByRole("checkbox").focus();
    await assertPane("Edit rule, enlarged");
    await shot("rule-large");
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "";
    });
    await page.keyboard.press("Escape");
    await pane.waitFor({ state: "hidden" });
    await row("Penalty lengths").click();
    const text = pane.getByRole("textbox", { name: "Text" });
    const changed = "A minor penalty lasts two minutes.";
    await text.fill(changed);
    // The original is offered for a rule that was edited.
    await button("Restore", pane).click();
    const restore = dialog("Restore Penalty lengths?");
    await restore.getByText(view.entries[1].seed_body).waitFor();
    await shot("restore");
    await page.keyboard.press("Escape");
    await restore.waitFor({ state: "hidden" });
    await button("Restore", pane).and(page.locator(":focus")).waitFor();
    await button("Restore", pane).click();
    await button("Keep the change", restore).click();
    await restore.waitFor({ state: "hidden" });
    assert.equal(writes.length, 0);
    assert.equal(await text.inputValue(), changed);
    await button("Save", pane).click();
    await pane.getByText(asSaid("Text is 1 to 300 characters.")).waitFor();
    assert.equal(await text.inputValue(), changed);
    await shot("invalid");
    const wide = width >= 1100;
    if (wide) {
      // Another rule starts without this one's refusal.
      await row("Captains").click();
      await pane.getByRole("heading", { name: "Captains" }).waitFor();
      assert.equal(
        await pane.getByText(asSaid("Text is 1 to 300 characters.")).count(),
        0,
      );
      // Words not saved hold Publish back, and the rule that has them opens.
      await button("Publish").click();
      await page.getByText("Penalty lengths not saved").waitFor();
      await pane.getByRole("heading", { name: "Penalty lengths" }).waitFor();
      assert.equal(await dialog("Publish 2026?").count(), 0);
      assert.equal(await text.inputValue(), changed);
    }
    let release;
    hold = new Promise((resolve) => {
      release = resolve;
    });
    await button("Save", pane).click();
    if (wide) {
      // A save on its way keeps its rule.
      await row("Captains").click();
      await pane.getByRole("heading", { name: "Penalty lengths" }).waitFor();
    }
    release();
    await table.getByText(changed).first().waitFor({ state: "attached" });
    await pane.waitFor({ state: "hidden" });
    assert.equal(writes.at(-1).expectedVersion, 1);
    await row("Penalty lengths").click();
    await button("Restore", pane).click();
    await button("Restore", restore).click();
    await pane.waitFor({ state: "hidden" });
    await table
      .getByText(view.entries[1].seed_body)
      .first()
      .waitFor({ state: "attached" });
    assert.equal(writes.at(-1).action, "rule-entry-restore");
    assert.equal(writes.at(-1).expectedVersion, 2);
    assert.equal(await button("New version").count(), 0);
    await button("Publish").click();
    const publish = dialog("Publish 2026?");
    await publish.waitFor();
    await shot("publish");
    await button("Publish", publish).click();
    await button("New version").waitFor();
    assert.equal(writes.at(-1).action, "rule-set-publish");
    assert.equal(writes.at(-1).expectedVersion, 0);
    // Editing a published rule opens the same rule on a copy, and keeps the search.
    await search.fill("captain");
    await row("Captains").click();
    await button("Edit", pane).click();
    await pane.getByRole("textbox", { name: "Text" }).waitFor();
    await pane.getByRole("heading", { name: "Captains" }).waitFor();
    assert.equal(writes.at(-1).action, "rule-set-copy");
    assert.equal(writes.at(-1).setId, "set1");
    await shot("copy");
    await pane
      .getByRole("textbox", { name: "Text" })
      .fill("Teams name one Captain.");
    await button("Save", pane).click();
    const copied = table.getByText(asSaid("Teams name one Captain.")).first();
    await copied.waitFor({ state: "attached" });
    await pane.waitFor({ state: "hidden" });
    assert.equal(writes.at(-1).setId, "draft-2");
    assert.equal(writes.at(-1).key, "captains");
    assert.equal(writes.at(-1).expectedVersion, 0);
    assert.equal(await search.inputValue(), "captain");
    assert.equal(await button("New version").count(), 0);
    await shot("draft");
    await version.click();
    await versions.filter({ hasText: "In use" }).click();
    await table
      .getByText(view.entries[0].body)
      .first()
      .waitFor({ state: "attached" });
    assert.equal(await search.inputValue(), "captain");
    assert.equal(await button("Publish").count(), 0);
    await button("Open the draft").waitFor();
    await version.click();
    await button("New version").waitFor();
    await versions.filter({ hasText: "Draft" }).click();
    await copied.waitFor({ state: "attached" });
    assert.equal(new URL(page.url()).searchParams.get("set"), "draft-2");
    await search.fill("captain");
    await page.waitForURL(/captain/);
    await page.reload();
    await copied.waitFor({ state: "attached" });
    assert.equal(await search.inputValue(), "captain");
    assert.equal(await page.getByRole("dialog").count(), 0);
    // Non-editors may read and search the bound version.
    published = undefined;
    Object.assign(state, structuredClone(view), {
      canEdit: false,
      fileChanged: false,
    });
    state.league.state = state.sets[0].state = "published";
    await page.reload();
    await page.getByText("Couldn’t load rules").waitFor();
    assert.equal(await table.count(), 0);
    await page.goto(`${origin}/rules?guild=${guild}`);
    await search.fill("captain");
    await row("Captains").click();
    await pane.getByText(view.entries[0].body).waitFor();
    assert.equal(
      await page
        .getByRole("button", { name: /^(Edit|New version|Publish)/ })
        .count(),
      0,
    );
    await shot("read-only");
    await page.keyboard.press("Escape");
    await pane.waitFor({ state: "hidden" });
    await search.fill("");
    await row("Penalty lengths").click();
    const local = pane.getByRole("link", { name: /Local penalties/ });
    assert.equal(
      await local.getAttribute("href"),
      view.entries[1].related[0].url,
    );
    assert.equal(await local.getAttribute("target"), "_blank");
    assert.equal(await local.getAttribute("rel"), "noreferrer");
    await page.goto(`${origin}/rules?guild=${guild}&rule=${"0".repeat(32)}`);
    await page.getByText(/^No rules found/).waitFor();
    assert.equal(await table.count(), 0);
    await button("All rules").click();
    await row("Penalty lengths").waitFor();
    grants.administrator = false;
    listed.servers[0].administrator = false;
    state.canEdit = true;
    state.league.state = state.sets[0].state = "draft";
    await page.goto(`${origin}/rules?guild=${guild}`);
    await page.getByText("Couldn’t load rules").waitFor();
    assert.equal(await table.count(), 0);
    assert.equal(await button("Publish").count(), 0);
    Object.assign(state, {
      canEdit: false,
      groups: [],
      entries: [],
      sets: [],
      league: null,
    });
    await page.reload();
    await page.getByText(/^No rules yet/).waitFor();
    const rulebooks = page
      .getByRole("main")
      .getByRole("link", { name: "Enable a rulebook", exact: true });
    assert.equal(await rulebooks.count(), 0);
    grants.administrator = true;
    listed.servers[0].administrator = true;
    state.canEdit = true;
    await page.reload();
    await rulebooks.waitFor();
    const settings = new URL(await rulebooks.getAttribute("href"), origin);
    assert.equal(settings.pathname, "/settings/teams");
    assert.equal(settings.searchParams.get("part"), "rulebooks");
    await shot("no-books");
    // A single draft is still selectable without a published league edition.
    state.sets = [{ ...view.sets[0], id: "removed" }];
    await page.reload();
    await button("Version Choose a version").click();
    await versions.filter({ hasText: "Draft" }).click();
    await page.getByText("Version not found").waitFor();
    await button("Current rules").click();
    await button("Version Choose a version").waitFor();

    assert.deepEqual(failures, [], `${size}: page errors`);
    await context.close();
  }
} finally {
  await browser.close();
}
