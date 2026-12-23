import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { assertLayerFits } from "./browser-media.mjs";
import { chromium } from "./browsers.mjs";
import { assertTapTargets } from "./office-navigation.mjs";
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

    const state = structuredClone(view);
    const writes = [];
    let refuseSave = true;
    let published;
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
    await page.route(`${origin}/api/team/action**`, (r) => {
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
    await page.goto(`${origin}/rules?guild=${guild}`);
    await page
      .getByRole("heading", { name: "USA Hockey", level: 2, exact: true })
      .waitFor();
    assert.equal(await page.locator(".rule-library h2").count(), 1);
    await assertTapTargets(page.getByRole("link", { name: "Open file" }));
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
    await page.getByText("Draft", { exact: true }).waitFor();
    const local = page.getByRole("link", { name: "Local penalties" });
    assert.equal(
      await local.getAttribute("href"),
      view.entries[1].related[0].url,
    );
    assert.equal(await local.getAttribute("target"), "_blank");
    assert.equal(await local.getAttribute("rel"), "noreferrer");
    await shot("list");
    const topic = page.getByRole("combobox", { name: "Topic", exact: true });
    await topic.click();
    await page.getByRole("option", { name: "Penalties", exact: true }).click();
    await page.getByText("Misconduct", { exact: true }).waitFor();
    assert.equal(
      await page
        .locator(".rule-library")
        .getByText("Captains", { exact: true })
        .count(),
      0,
    );
    await shot("topic");
    await topic.click();
    await page.getByRole("option", { name: "All", exact: true }).click();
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

    const button = (name, root = page) =>
      root.getByRole("button", { name, exact: true });
    const dialog = (name) => page.getByRole("dialog", { name, exact: true });
    const edit = button("Edit Penalty lengths");
    await edit.press("Enter");
    const editor = dialog("Penalty lengths");
    await editor.waitFor();
    await assertLayerFits(editor, "Edit rule");
    await shot("edit");
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await editor.getByRole("checkbox").focus();
    await assertLayerFits(editor, "Edit rule, enlarged");
    await shot("rule-large");
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "";
    });
    await page.keyboard.press("Escape");
    await editor.waitFor({ state: "hidden" });
    await edit.click();
    const text = editor.getByRole("textbox", { name: "Text" });
    const changed = "A minor penalty lasts two minutes.";
    await text.fill(changed);
    await button("Restore", editor).click();
    const restore = dialog("Restore Penalty lengths?");
    await restore.getByText(view.entries[1].seed_body).waitFor();
    await shot("restore");
    await page.keyboard.press("Escape");
    await restore.waitFor({ state: "hidden" });
    await button("Restore", editor).and(page.locator(":focus")).waitFor();
    await button("Restore", editor).click();
    await button("Cancel", restore).click();
    await editor.waitFor();
    assert.equal(writes.length, 0);
    assert.equal(await text.inputValue(), changed);
    await button("Save", editor).click();
    await editor.getByText("Text is 1 to 300 characters.").waitFor();
    assert.equal(await text.inputValue(), changed);
    await shot("invalid");
    await button("Save", editor).click();
    await page.getByText(changed).waitFor();
    assert.equal(writes.at(-1).expectedVersion, 1);
    await edit.click();
    await button("Restore", editor).click();
    await button("Restore", restore).click();
    await editor.waitFor({ state: "hidden" });
    await page.getByText(view.entries[1].seed_body).waitFor();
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
    // Editing a published rule opens the same rule on a copy, with the lookup intact.
    const search = page.getByRole("searchbox", { name: "Search rules" });
    await search.fill("captain");
    await button("Edit Captains").click();
    const copy = dialog("Captains");
    await copy.waitFor();
    assert.equal(writes.at(-1).action, "rule-set-copy");
    assert.equal(writes.at(-1).setId, "set1");
    await shot("copy");
    await copy
      .getByRole("textbox", { name: "Text" })
      .fill("Teams name one Captain.");
    await button("Save", copy).click();
    await page.getByText("Teams name one Captain.").waitFor();
    assert.equal(writes.at(-1).setId, "draft-2");
    assert.equal(writes.at(-1).key, "captains");
    assert.equal(writes.at(-1).expectedVersion, 0);
    assert.equal(await search.inputValue(), "captain");
    assert.equal(await button("New version").count(), 0);
    await shot("draft");
    const version = page.getByRole("combobox", {
      name: "Version",
      exact: true,
    });
    await version.click();
    await page
      .getByRole("option", { name: "League guidelines 2026", exact: true })
      .click();
    await page.getByText(view.entries[0].body).waitFor();
    assert.equal(await search.inputValue(), "captain");
    assert.equal(await button("Publish").count(), 0);
    await button("New version").waitFor();
    await version.click();
    await page.getByRole("option", { name: /2026 .*draft/ }).click();
    await page.getByText("Teams name one Captain.").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("set"), "draft-2");
    await page.reload();
    await page.getByText("Teams name one Captain.").waitFor();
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
    await page.getByText("Rules unavailable.").waitFor();
    assert.equal(await page.locator(".rule-library").count(), 0);
    await page.goto(`${origin}/rules?guild=${guild}`);
    await page
      .getByRole("heading", { name: "USA Hockey", level: 2, exact: true })
      .waitFor();
    await search.fill("captain");
    await page.getByText(view.entries[0].body).waitFor();
    assert.equal(
      await page
        .getByRole("button", { name: /^(Edit |New version|Publish)/ })
        .count(),
      0,
    );
    await shot("read-only");
    grants.administrator = false;
    listed.servers[0].administrator = false;
    state.canEdit = true;
    state.league.state = state.sets[0].state = "draft";
    await page.reload();
    await page.getByText("Rules unavailable.").waitFor();
    assert.equal(await page.locator(".rule-library").count(), 0);
    assert.equal(await button("Publish").count(), 0);
    Object.assign(state, {
      canEdit: false,
      groups: [],
      entries: [],
      sets: [],
      league: null,
    });
    await page.reload();
    await page.getByText("No rules yet.").waitFor();
    const books = page.getByRole("link", { name: "Rulebooks", exact: true });
    assert.equal(await books.count(), 0);
    grants.administrator = true;
    listed.servers[0].administrator = true;
    state.canEdit = true;
    await page.reload();
    await books.waitFor();
    const settings = new URL(await books.getAttribute("href"), origin);
    assert.equal(settings.pathname, "/settings/teams");
    assert.equal(settings.searchParams.get("part"), "rulebooks");
    await shot("no-books");
    // A single draft is still selectable without a published league edition.
    state.sets = [{ ...view.sets[0], id: "removed" }];
    await page.reload();
    await version.click();
    await page.getByRole("option", { name: /2026 .*draft/ }).click();
    await page.getByText("Rule set not found.").waitFor();
    await button("Current rules").click();
    await version.waitFor();

    assert.deepEqual(failures, [], `${size}: page errors`);
    await context.close();
  }
} finally {
  await browser.close();
}
