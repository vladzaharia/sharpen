import assert from "node:assert/strict";
import { assertLayerFits, assertStyleOrder } from "./browser-media.mjs";
import { checkOfficeHone } from "./office-hone-check.mjs";
import { asSaid } from "./said.mjs";

/** Team management and administrator settings. No writes reach the preview worker. */
export async function checkTeamEditors({
  page,
  origin,
  guildId,
  team,
  team2,
  screenshot,
}) {
  await checkOfficeHone({ page, origin, guildId, team, screenshot });
  const first = { ...team, logo_emoji_id: null, logo_emoji_name: null };
  const second = { ...team2, role_ids: ["100000000000000501"] };
  const teams = [first, second];
  const roles = [
    ...teams.map((t) => ({ name: t.name, id: t.role_ids[0], color: null })),
    { name: "Owls subs", id: "100000000000000502", color: null },
  ];
  const channels = ["ice-owls", "fog-hawks", "owls-news", "general"].map(
    (name, i) => ({
      name,
      id: `10000000000000060${i}`,
      state: ["ok", "ok", "no-access", "public"][i],
      viewRoleIds: i === 0 ? [first.role_ids[0]] : [],
    }),
  );
  const links = teams.map((t, i) => ({
    id: t.id,
    roles: [{ id: t.role_ids[0], conflict: null }],
    channelId: channels[i].id,
    channelConflict: null,
    stamp: "initial",
    posts: 4 - i,
    thread: null,
    unadded: [],
    effective: null,
  }));
  const logos = Object.fromEntries(
    teams.map((t) => [
      t.id,
      {
        emojiId: t.logo_emoji_id,
        emojiName: t.logo_emoji_name,
        source: "league",
        league: null,
        upload: null,
      },
    ]),
  );
  const suggestions = [
    { kind: "team-role", targetRef: roles[2].id },
    { kind: "team-channel", targetRef: channels[2].id },
  ].map((item) => ({
    ...item,
    teamId: first.id,
    evidence: ["name"],
    strong: true,
  }));
  const data = {
    guildId,
    teams,
    roles,
    channels,
    links,
    logos,
    suggestions,
    teamModule: true,
    manager: true,
    rankRoleIds: [],
    guildRoleIds: roles.map((r) => r.id),
    emojis: [{ id: team.logo_emoji_id, name: "ice_owls" }],
    leagueLogos: {},
    leagueOptions: {
      name: "Community league",
      teams: [
        { key: "ice", name: "Ice Owls", division: "North", season: "Winter" },
      ],
    },
    reinstallUrl: `https://discord.com/oauth2/authorize?guild_id=${guildId}`,
    csrf: "fixture-csrf",
  };
  const paths = ["teams", "profile-action", "emoji-image"].map(
    (path) => `${origin}/api/${path}?*`,
  );
  const writes = [];
  const stale = "This team changed. Review the latest details.";
  let readError, refusal;
  let delay;
  const read = async (route) => {
    if (readError)
      return route.fulfill({ status: 400, json: { error: readError } });
    return route.fulfill({ json: data });
  };
  const save = async (route) => {
    const body = route.request().postDataJSON();
    writes.push(body);
    if (delay) await delay.promise;
    if (refusal) {
      const error = refusal;
      refusal = undefined;
      if (error === stale) {
        first.name = "Harbor Owls";
        first.label_color = "#123456";
        readError = "Unable to refresh this team.";
      }
      if (error.startsWith("Changed by")) links[0].stamp = "new";
      return route.fulfill({ status: 400, json: { error } });
    }
    if (body.action === "team-suggestion-dismiss")
      data.suggestions = data.suggestions.filter(
        (item) => item.targetRef !== body.targetRef,
      );
    return route.fulfill({ json: { saved: true, applied: 1 } });
  };
  const noImage = (route) => route.fulfill({ status: 404, body: "" });
  const handlers = [read, save, noImage];
  for (const [index, path] of paths.entries())
    await page.route(path, handlers[index]);
  const previous = page.viewportSize();
  const address = `${origin}/teams?guild=${guildId}`;
  const list = page.getByRole("table", { name: "Teams", exact: true });
  const button = (root, name) =>
    root.getByRole("button", { name, exact: true });
  const dialog = (name) => page.getByRole("dialog", { name, exact: true });
  const menu = async (name, action) => {
    await button(page, `Actions for ${name}`).click();
    await page.getByRole("menuitem", { name: action, exact: true }).click();
  };
  const role = dialog("Ice Owls roles"),
    channel = dialog("Ice Owls channel");
  // The pane is titled by the team's saved name, which the stale read changes.
  const edit = page.getByRole("dialog", { name: /^Edit (Ice|Harbor) Owls$/ }),
    add = dialog("Add team");
  const close = async (layer) => {
    await page.keyboard.press("Escape");
    await layer.waitFor({ state: "hidden" });
  };
  const clickSave = async (layer, name = "Save") => {
    const before = writes.length;
    await button(layer, name).click();
    await layer.waitFor({ state: "hidden" });
    assert.equal(writes.length, before + 1);
    return writes.at(-1);
  };
  const go = async () => {
    await page.goto(address);
    await list.waitFor();
  };
  try {
    await page.goto(`${address}&action=add-team`);
    await add.waitFor();
    await assertStyleOrder(page, "office-roster");
    const choose = add.getByRole("combobox", { name: "Team", exact: true });
    assert.ok(await button(add, "Add team").isDisabled());
    await choose.click();
    await page
      .getByRole("option", { name: "Ice Owls · North · Winter" })
      .click();
    assert.ok(await button(add, "Add team").isEnabled());
    await close(add);
    await page.waitForURL((url) => !url.searchParams.has("action"));
    assert.equal(writes.length, 0);
    await button(page, "Add team").click();
    await choose.click();
    await page.getByRole("option", { name: "Other team" }).click();
    const name = add.getByRole("textbox", { name: "Name", exact: true });
    await name.fill("SønderjyskE");
    const url = add.getByRole("textbox", {
      name: "Community league team link",
    });
    await url.fill("invalid");
    await button(add, "Add team").click();
    assert.equal(writes.length, 0);
    await url.fill("https://league.example/team/32");
    await screenshot("team-manual");
    await button(add, "Add jersey colors").click();
    assert.ok(
      await add
        .getByRole("radio", { name: "App colors", exact: true })
        .isChecked(),
    );
    const field = (name) => add.getByRole("textbox", { name, exact: true });
    await field("Home primary").fill("#xyz");
    await button(add, "Add team").click();
    assert.equal(writes.length, 0);
    const jerseys = {
      home: { primary: "#102c58", secondary: "#ff941a" },
      away: { primary: "#fff8e9", secondary: "#1281de" },
    };
    const previews = add.locator(".office-team-form__jerseys-themes img");
    const before = await previews.first().getAttribute("src");
    for (const [side, pair] of Object.entries(jerseys)) {
      for (const [role, hex] of Object.entries(pair)) {
        await field(`${side === "home" ? "Home" : "Away"} ${role}`).fill(
          hex.slice(1).toUpperCase(),
        );
      }
    }
    assert.equal(await previews.count(), 8);
    assert.notEqual(await previews.first().getAttribute("src"), before);
    for (const src of await previews.evaluateAll((imgs) =>
      imgs.map((img) => img.src),
    )) {
      const drawing = decodeURIComponent(src);
      assert.ok(drawing.includes('viewBox="0 0 16 16"'));
      assert.doesNotMatch(drawing, /<rect|<clipPath|editions\//);
    }
    await add.getByRole("radio", { name: "Random", exact: true }).check();
    await add.getByRole("radio", { name: "Next game", exact: true }).check();
    await screenshot("team-jerseys");
    const created = await clickSave(add, "Add team");
    assert.deepEqual(created.jerseyColors, jerseys);
    assert.equal(created.loginJersey, "next");
    assert.equal(created.name, "SønderjyskE");
    assert.equal(created.teamUrl, "https://league.example/team/32");
    assert.equal(created.expectedTeam, undefined);

    await menu(first.name, "Edit team");
    const draft = edit.getByRole("textbox", { name: "Name" });
    await draft.fill("New Owls");
    await edit.getByRole("combobox", { name: "Emoji" }).click();
    await page.getByRole("option", { name: "ice_owls" }).click();
    refusal = stale;
    await button(edit, "Save").click();
    await edit.getByText("Couldn’t load the team").waitFor();
    assert.equal(writes.at(-1).expectedTeam.name, "Ice Owls");
    assert.equal(writes.at(-1).logoEmojiId, team.logo_emoji_id);
    assert.equal(await draft.inputValue(), "New Owls");
    assert.ok(await button(edit, "Save").isDisabled());
    readError = undefined;
    await button(edit, "Try again").click();
    await edit.getByRole("cell", { name: "Harbor Owls" }).waitFor();
    await screenshot("team-stale");
    await button(edit, "Keep mine").click();
    assert.equal(await draft.inputValue(), "New Owls");
    assert.equal(
      await edit.locator("input[type=color]").inputValue(),
      "#123456",
    );
    delay = Promise.withResolvers();
    await button(edit, "Save").click();
    await button(edit, "Save").and(page.locator(":disabled")).waitFor();
    await page.keyboard.press("Escape");
    assert.ok(await edit.isVisible());
    delay.resolve();
    await edit.waitFor({ state: "hidden" });
    delay = undefined;
    assert.equal(writes.length, 3);
    const saved = writes.at(-1);
    assert.equal(saved.name, "New Owls");
    assert.equal(saved.logoEmojiId, team.logo_emoji_id);
    assert.equal(saved.logoEmojiName, "ice_owls");
    assert.deepEqual(saved.expectedTeam, {
      id: first.id,
      name: "Harbor Owls",
      labelColor: "#123456",
      jerseys: null,
      logoEmojiId: null,
      logoEmojiName: null,
      source: "league",
      upload: null,
    });
    await menu(first.name, "Edit team");
    await draft.fill("Another name");
    refusal = stale;
    await button(edit, "Save").click();
    await edit.getByText("Couldn’t load the team").waitFor();
    readError = undefined;
    await button(edit, "Try again").click();
    await button(edit, "Use saved").click();
    assert.equal(await draft.inputValue(), first.name);
    const deleteTeam = button(edit, "Delete team");
    await deleteTeam.click();
    const deletion = dialog("Delete Harbor Owls?");
    await deletion.waitFor();
    await close(deletion);
    await deleteTeam.and(page.locator(":focus")).waitFor();
    await deleteTeam.click();
    refusal = "Finish or cancel this team’s games first.";
    await button(deletion, "Delete team").click();
    // A team that is held says why, offers no delete, and leads to its games.
    const blocked = dialog("Harbor Owls cannot be deleted yet");
    await blocked.getByText(/Finish or cancel/).waitFor();
    assert.equal(await button(blocked, "Delete team").count(), 0);
    await screenshot("team-delete-blocked");
    await close(blocked);
    assert.equal(await draft.inputValue(), first.name);
    await deleteTeam.click();
    refusal = "Finish or cancel this team’s games first.";
    await button(deletion, "Delete team").click();
    await button(blocked, "View games").click();
    await page.waitForURL(
      (url) =>
        url.pathname === "/games" && url.searchParams.get("team") === first.id,
    );
    // The address is there before the games are: leave once they stand.
    await page.getByRole("heading", { name: "Games", exact: true }).waitFor();
    await go();
    await menu(first.name, "Edit team");
    await deleteTeam.click();
    const deleted = await clickSave(deletion, "Delete team");
    assert.equal(deleted.action, "team-delete");
    assert.equal(deleted.id, first.id);
    await edit.waitFor({ state: "hidden" });
    first.name = "Ice Owls";
    await go();

    await menu(first.name, "Edit roles");
    const roleSearch = role.getByRole("searchbox");
    await roleSearch.fill("nobody");
    await button(role, "Clear search").click();
    const subs = role.getByRole("checkbox", { name: "@Owls subs" });
    await subs.check();
    refusal = "Changed by Miigwan just now.";
    await button(role, "Save").click();
    await button(role, "Keep mine").waitFor();
    assert.ok(await subs.isChecked());
    assert.ok(await button(role, "Save").isDisabled());
    await screenshot("team-roles-stale");
    await button(role, "Keep mine").click();
    const current = await clickSave(role);
    assert.equal(current.expected, "new");
    assert.deepEqual(current.roleIds, [roles[0].id, roles[2].id]);
    await menu(first.name, "Edit roles");
    await role.getByRole("checkbox", { name: "@Fog Hawks" }).check();
    await button(role, "Move role").click();
    const move = dialog("Move @Fog Hawks to Ice Owls?");
    await move
      .getByText(asSaid("Fog Hawks loses @Fog Hawks and keeps no role."))
      .waitFor();
    await screenshot("team-role-move");
    await button(move, "Back").click();
    await move.waitFor({ state: "hidden" });
    await button(role, "Move role").click();
    const moved = await clickSave(move, "Move role");
    assert.equal(moved.move, true);
    assert.deepEqual(moved.roleIds, [roles[0].id, roles[1].id]);
    await menu(first.name, "Edit roles");
    await role.getByRole("checkbox", { name: "None" }).check();
    await button(role, "Save").click();
    const cleared = await clickSave(
      dialog("Clear roles for Ice Owls?"),
      "Clear roles",
    );
    assert.deepEqual(cleared.roleIds, []);

    await menu(first.name, "Edit channel");
    const held = channel.getByRole("radio", { name: "#fog-hawks" });
    await held.check();
    await button(channel, "Move channel").click();
    const posts = dialog("Move posts to #fog-hawks?");
    await posts.getByText("4 scheduled posts").waitFor();
    await posts.getByText("3 scheduled posts").waitFor();
    await screenshot("team-posts-move");
    await close(posts);
    assert.ok(await held.isChecked());
    await button(channel, "Move channel").click();
    const linked = await clickSave(posts, "Move posts");
    assert.equal(linked.move, true);
    assert.equal(linked.channelId, channels[1].id);
    await menu(first.name, "Edit channel");
    await channel.getByRole("radio", { name: "None" }).check();
    await button(channel, "Save").click();
    const clear = dialog("Clear channel?");
    await clear.getByText("4 scheduled posts").waitFor();
    await screenshot("team-posts-clear");
    const removed = await clickSave(clear, "Clear channel");
    assert.equal(removed.channelId, null);

    first.role_ids = [];
    links[0].roles = [];
    links[0].channelId = null;
    await go();
    await button(page, "Review").click();
    const offers = dialog("Suggestions");
    await assertLayerFits(offers, "Suggestions");
    await screenshot("team-suggestions");
    await button(offers, "Link #owls-news").click();
    const one = dialog("Link #owls-news?");
    const single = await clickSave(one, "Link");
    assert.equal(single.items[0].kind, "team-channel");
    assert.equal(single.strongOnly, false);
    await page.getByText(asSaid("Saved #owls-news.")).waitFor();
    await button(offers, "Link all 2").click();
    const all = dialog("Link 2 suggestions?");
    await assertLayerFits(all, "Link strong suggestions");
    await screenshot("team-link-all");
    const applied = await clickSave(all, "Link 2");
    assert.equal(applied.items.length, 2);
    assert.equal(applied.strongOnly, undefined);
    await page
      .getByText(asSaid("Linked 1 of 2. Other links changed."))
      .waitFor();
    // A dismissed row hands the focus to the row that takes its place, the last one to Close.
    const left = [...data.suggestions];
    await button(offers, "Dismiss @Owls subs").click();
    await button(offers, "Dismiss #owls-news")
      .and(page.locator(":focus"))
      .waitFor();
    assert.equal(writes.at(-1).action, "team-suggestion-dismiss");
    await page.keyboard.press("Enter");
    await offers.getByText("No suggestions", { exact: true }).waitFor();
    await button(offers, "Close").and(page.locator(":focus")).waitFor();
    assert.equal(await button(page, "Review").count(), 0);
    await close(offers);
    data.suggestions = left;
    await go();
    await menu(first.name, "Link roles");
    await button(role, "Dismiss @Owls subs").click();
    await button(role, "Dismiss @Owls subs").waitFor({ state: "hidden" });
    assert.equal(writes.at(-1).kind, "team-role");
    await close(role);
    first.role_ids = [roles[0].id];
    links[0].roles = [{ id: roles[0].id, conflict: null }];
    links[0].thread = "permission";
    links[0].effective = { channelId: channels[3].id, via: "team.games" };
    await go();
    await button(page, "Actions for Ice Owls").click();
    const reinstall = page.getByRole("menuitem", { name: "Reinstall" });
    assert.equal(
      new URL(await reinstall.evaluate((a) => a.href)).searchParams.get(
        "guild_id",
      ),
      guildId,
    );
    await page.keyboard.press("Escape");
    await menu(first.name, "Edit channel");
    await button(channel, "Dismiss #owls-news").click();
    await button(channel, "Dismiss #owls-news").waitFor({ state: "hidden" });
    assert.equal(writes.at(-1).kind, "team-channel");
    await close(channel);
    await go();
    for (const [width, height] of [
      [1440, 900],
      [820, 1180],
      [390, 844],
      [667, 320],
      [320, 568],
    ]) {
      await page.setViewportSize({ width, height });
      await screenshot(`teams-${width}`);
    }
    // With a team's side open the columns that do not fit give way whole.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page
      .getByRole("table", { name: "Teams" })
      .getByText(first.name, { exact: true })
      .click();
    await page.locator(".office-team").waitFor();
    await page.waitForFunction(() => {
      const table = document.querySelector(".ui-data-table table");
      return table.offsetWidth <= table.closest("section").clientWidth;
    });
    await screenshot("teams-side-1440");
    await page.setViewportSize({ width: 320, height: 568 });
    await go();
    await page.evaluate(
      () => (document.documentElement.style.fontSize = "200%"),
    );
    await menu(first.name, "Edit channel");
    await assertLayerFits(channel, "Team channel at 200%");
    await screenshot("team-channel-200");
    await close(channel);
    await screenshot("teams-200");
    await page.evaluate(() =>
      document.documentElement.style.removeProperty("font-size"),
    );
    await menu(first.name, "Edit team");
    await draft.fill("Orphaned draft");
    data.teams = [];
    refusal = "This team was deleted.";
    await button(edit, "Save").click();
    await edit.getByText(asSaid("This team was deleted.")).waitFor();
    assert.ok(await button(edit, "Save").isDisabled());
    assert.equal(await draft.inputValue(), "Orphaned draft");
    await close(edit);
    await page.goto(address);
    await page.getByText("No teams yet").waitFor();
    await screenshot("teams-empty");
  } finally {
    delay?.resolve();
    for (const [index, path] of paths.entries())
      await page.unroute(path, handlers[index]);
    await page.evaluate(() =>
      document.documentElement.style.removeProperty("font-size"),
    );
    await page.setViewportSize(previous);
  }
}
