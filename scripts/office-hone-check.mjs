// @ts-check
import assert from "node:assert/strict";
import { isMutationId } from "../src/core/ledger.ts";
import { factorKeys, premiumFactor } from "../src/team/coaching/factors.ts";
import { assertLayerFits } from "./browser-media.mjs";
import { staffProfile } from "./staff-fixture.mjs";

/** @typedef {import("playwright").Locator} Locator */
/** @typedef {import("../src/team/coaching/video-api").VideoOptions} VideoOptions */
/** @typedef {{page:import("playwright").Page, origin:string, guildId:string, team:{id:string,name:string}, screenshot:(name:string)=>Promise<void>}} Context */

/** A previously funded month still shows committed usage after approval lapses.
 * @param {string} teamId @param {boolean} funded
 * @returns {{usage:import("../src/team/coaching/video-api").VideoUsage,jobs:VideoOptions["jobs"]}}
 */
function usage(teamId, funded) {
  return {
    usage: {
      teamId,
      month: "2030-01",
      enabled: funded,
      upload: funded,
      livebarn: funded,
      used: { footageMinutes: 120, downloads: 4, downloadMinutes: 120 },
      remaining: { footageMinutes: 480, downloads: 6, downloadMinutes: 180 },
    },
    jobs: [
      {
        id: "10000000-0000-4000-8000-000000000001",
        gameId: null,
        startsAt: 1_893_788_000,
        created: 1_893_798_000,
        level: "medium",
        state: "uncertain",
        title: "Private matchup",
        error: "Private failure",
        clips: 0,
        seen: 0,
        coverage: null,
      },
    ],
  };
}

/** @param {Context} context */
export async function checkOfficeHone({
  page,
  origin,
  guildId,
  team,
  screenshot,
}) {
  const csrf = "office-hone-csrf";
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
  const access = {
    administrator: true,
    profileAdmin: true,
    server: true,
    hone: true,
    eligible: false,
    plus: false,
  };
  /** @type {typeof factorKeys} */
  let disabled = [];
  let revision = 0,
    reads = 0,
    funded = false;
  const ids = new Set();
  const stale = "Settings changed. Refresh and try again.";
  /** @param {import("playwright").Route} route */
  const mock = async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const read = request.method() === "GET";
    if (read && pathname === "/api/profile" && !access.profileAdmin)
      return staffProfile(route, ["team"], {
        administrator: false,
        manager: true,
        operator: false,
        scheduler: false,
      });
    if (read && pathname !== "/api/team/team" && !pathname.includes("/hone"))
      return route.fallback();
    assert.equal(searchParams.get("guild"), guildId);
    assert.equal(request.headers()["x-sharpen-guild"], guildId);
    const hone = access.server && access.hone;
    const plus = hone && access.eligible && access.plus;
    if (read && pathname === "/api/team/team") {
      assert.equal(searchParams.get("id"), team.id);
      return route.fulfill({
        headers,
        json: {
          guildId,
          csrf,
          team,
          members: [],
          history: [
            {
              id: 1,
              at: 1_893_798_000_000,
              who: "Staff",
              what: "Roles changed",
            },
          ],
          messages: null,
          manager: true,
          administrator: access.administrator,
          method: hone ? "smart" : "traditional",
          lineupEnabled: true,
          matchPositions: true,
          honeEnabled: hone,
          ...(access.administrator && {
            serverHoneEnabled: access.server,
            ...(access.eligible && { honePlusEnabled: plus }),
          }),
        },
      });
    }
    assert.ok(
      access.administrator && access.profileAdmin && access.server,
      "Restricted team settings request",
    );
    if (!read) {
      assert.equal(request.method(), "POST");
      assert.equal(request.headers()["x-csrf-token"], csrf);
      const { requestId, ...body } = request.postDataJSON();
      assert.ok(isMutationId(requestId) && !ids.has(requestId));
      ids.add(requestId);
      if (pathname === "/api/team/action") {
        const { action, enabled } = body;
        assert.deepEqual(body, { teamId: team.id, action, enabled });
        assert.equal(typeof enabled, "boolean");
        if (action === "hone") access.hone = enabled;
        else {
          assert.equal(action, "hone-plus");
          assert.ok(hone && access.eligible);
          access.plus = enabled;
        }
        return route.fulfill({ headers, json: { saved: true } });
      }
      assert.ok(hone);
      assert.equal(pathname, "/api/team/hone");
      assert.deepEqual(body, {
        team: team.id,
        action: "preferences",
        revision: body.revision,
        disabled: factorKeys.filter(
          (id) => (plus || !premiumFactor(id)) && body.disabled.includes(id),
        ),
      });
      if (body.revision !== revision)
        return route.fulfill({ headers, status: 400, json: { error: stale } });
      disabled = [
        ...body.disabled,
        ...disabled.filter((id) => !plus && premiumFactor(id)),
      ];
      revision++;
    } else {
      assert.equal(searchParams.get("team"), team.id);
      reads++;
    }
    assert.equal(pathname, "/api/team/hone");
    return route.fulfill({
      headers,
      json: {
        guildId,
        csrf,
        hone,
        plus,
        revision,
        disabled: disabled.filter((id) => plus || !premiumFactor(id)),
        ...(plus && usage(team.id, funded)),
      },
    });
  };
  const previous = page.viewportSize();
  const api = `${origin}/api/**`;
  /** @param {string} name */
  const button = (name) => page.getByRole("button", { name, exact: true });
  /** @param {string} name */
  const toggle = (name) => page.getByRole("switch", { name, exact: true });
  /** @param {string} name @param {boolean} checked */
  const flip = async (name, checked) => {
    const control = toggle(name);
    assert.equal(await control.isChecked(), !checked, name);
    await control.click();
    await page
      .getByRole("switch", { name, exact: true, checked, disabled: false })
      .waitFor();
  };
  const ranking = button("Ranking sources");
  const budget = button("Video usage");
  const sources = page.getByRole("dialog", { name: "Ranking sources" });
  const sheet = page.getByRole("dialog", { name: "Video usage" });
  const ordinaryOnly = async () => {
    const premium =
      /Hone\+|Video usage|Video strengths|Opponent matchups|Recent analysis|Game film updated|LiveBarn/i;
    assert.equal(await toggle("Hone+").count(), 0);
    assert.equal(await budget.count(), 0);
    assert.equal(await page.getByText(premium).count(), 0);
    assert.equal(await page.getByLabel(premium).count(), 0);
  };
  /** @param {Locator} dialog */
  const close = async (dialog) => {
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  };
  await page.route(api, mock);
  try {
    await page.goto(`${origin}/teams/${team.id}?guild=${guildId}`);
    await ranking.waitFor();
    assert.ok(await toggle("Allow Hone").isChecked());
    assert.ok(await toggle("Team lineups").isChecked());
    assert.ok(await toggle("Match positions").isChecked());
    const method = page.getByRole("combobox", { name: "Lineup method" });
    assert.match((await method.textContent()) ?? "", /Hone/);
    await ordinaryOnly();
    await screenshot("team-hone-ordinary");
    await button("Team actions").click();
    await page.getByRole("menuitem", { name: "History" }).click();
    const history = page.getByRole("list", { name: "History" });
    await history.getByText("Roles changed").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("detail"), "history");
    await ordinaryOnly();
    await close(history);
    assert.equal(reads, 0);
    await ranking.click();
    await sources.getByRole("heading", { name: "SmartMatch" }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("detail"), "sources");
    await page.goBack();
    await sources.waitFor({ state: "hidden" });
    await page.goForward();
    await sources.getByRole("heading", { name: "SmartMatch" }).waitFor();
    assert.equal(await sources.getByRole("switch").count(), 4);
    await ordinaryOnly();
    for (const name of [
      "Scoring balance",
      "Complementary skills",
      "Time together",
      "Even rotation",
    ])
      assert.ok(await toggle(name).isChecked());
    await flip("Time together", false);
    assert.deepEqual(disabled, ["chemistry"]);
    await close(sources);
    await flip("Allow Hone", false);
    assert.equal((await method.count()) + (await ranking.count()), 0);
    await ordinaryOnly();
    await flip("Allow Hone", true);
    await ranking.waitFor();
    await ordinaryOnly();

    // An explicit false grants the switch without exposing video usage.
    access.eligible = true;
    await page.reload();
    await ranking.waitFor();
    assert.ok(!(await toggle("Hone+").isChecked()));
    assert.equal(await budget.count(), 0);
    await flip("Hone+", true);
    await budget.waitFor();
    await ranking.click();
    await toggle("Video strengths").waitFor();
    assert.equal(await sources.getByRole("switch").count(), 6);
    assert.ok(!(await toggle("Time together").isChecked()));
    await flip("Video strengths", false);
    await flip("Opponent matchups", false);
    assert.deepEqual(disabled, ["chemistry", "video", "matchup"]);
    await assertLayerFits(sources, "Team ranking sources");
    await screenshot("team-ranking-sources");
    await close(sources);

    // An ordinary edit must omit both hidden choices. Restore them on opt-in.
    await flip("Hone+", false);
    assert.equal(await budget.count(), 0);
    await ranking.click();
    await toggle("Time together").waitFor();
    assert.equal(await sources.getByRole("switch").count(), 4);
    await flip("Time together", true);
    assert.deepEqual(disabled, ["video", "matchup"]);
    await close(sources);
    await flip("Hone+", true);
    await ranking.click();
    await toggle("Video strengths").waitFor();
    assert.ok(!(await toggle("Video strengths").isChecked()));
    assert.ok(!(await toggle("Opponent matchups").isChecked()));
    // A concurrent save wins. Refetch before a second edit.
    disabled.unshift("equalTime");
    revision++;
    await toggle("Scoring balance").click();
    await page.getByText(stale, { exact: true }).waitFor();
    await sources
      .getByRole("switch", {
        name: "Even rotation",
        checked: false,
        disabled: false,
      })
      .waitFor();
    assert.ok(await toggle("Scoring balance").isChecked());
    await flip("Video strengths", true);
    assert.deepEqual(disabled, ["equalTime", "matchup"]);
    await close(sources);

    const before = ids.size;
    // Keep the previous settings confirmation out of the usage sheet.
    await page
      .getByRole("button", { name: "Dismiss", exact: true })
      .evaluateAll((buttons) => {
        for (const button of buttons)
          if (button instanceof HTMLButtonElement) button.click();
      });
    await budget.click();
    await sheet.getByText("Video analysis is off.").waitFor();
    assert.equal(await sheet.getByText("Video sources").count(), 0);
    const refresh = sheet.getByRole("button", { name: "Refresh" });
    funded = true;
    await refresh.click();
    await sheet.getByText("Uploads and LiveBarn").waitFor();
    await sheet.getByRole("heading", { name: "January 2030 · PT" }).waitFor();
    assert.doesNotMatch(
      (await sheet.textContent()) ?? "",
      /\$|USD|cost|budget|credit|OpenAI|Anthropic/i,
    );
    const rows = await sheet
      .locator("dt")
      .evaluateAll((nodes) =>
        nodes.map((node) => [
          node.textContent,
          node.nextElementSibling?.textContent,
        ]),
      );
    assert.deepEqual(rows, [
      ["Video sources", "Uploads and LiveBarn"],
      ["Video time", "120 min used · 480 min left"],
      ["Recording blocks", "4 used · 6 left"],
      ["Recording time", "120 min used · 180 min left"],
    ]);
    const recent = sheet.getByRole("list", { name: "Recent analysis" });
    const entry = (await recent.textContent()) ?? "";
    assert.match(entry, /Medium scouting/);
    assert.match(entry, /Needs review/);
    assert.doesNotMatch((await sheet.textContent()) ?? "", /Private/);
    assert.equal(
      await sheet.locator("form, input, a, select, video, textarea").count(),
      0,
    );
    assert.equal(await sheet.getByRole("button").count(), 2);
    for (const { width, height } of [
      { width: 390, height: 844 },
      { width: 820, height: 1180 },
      { width: 1280, height: 900 },
    ]) {
      await page.setViewportSize({ width, height });
      await assertLayerFits(sheet, `Team usage at ${width}`);
      await screenshot(`team-hone-usage-${width}`);
    }
    await recent.scrollIntoViewIfNeeded();
    await screenshot("team-hone-recent");
    // Loss of eligibility must discard an open usage sheet even with a saved opt-in.
    access.eligible = false;
    await refresh.click();
    await sheet.getByText("Team access changed.").waitFor();
    assert.equal(await sheet.getByRole("meter").count(), 0);
    assert.equal(await recent.count(), 0);
    await sheet.getByRole("button", { name: "Refresh team" }).click();
    await sheet.waitFor({ state: "hidden" });
    await budget.waitFor({ state: "detached" });
    await ordinaryOnly();
    assert.equal(ids.size, before);

    access.eligible = true;
    await page.reload();
    await budget.waitFor();
    assert.ok(await toggle("Hone+").isChecked());
    await flip("Allow Hone", false);
    assert.ok(await toggle("Hone+").isDisabled());
    assert.equal((await ranking.count()) + (await budget.count()), 0);
    await flip("Allow Hone", true);
    await budget.waitFor();
    assert.ok(await toggle("Hone+").isChecked());
    const requests = reads;
    access.server = false;
    await page.reload();
    await toggle("Allow Hone").waitFor();
    assert.ok(await toggle("Allow Hone").isDisabled());
    assert.equal((await ranking.count()) + (await budget.count()), 0);
    access.server = true;
    // Either grant can go stale independently. Managers retain the lineup method.
    for (const grant of /** @type {const} */ ([
      "administrator",
      "profileAdmin",
    ])) {
      access[grant] = false;
      await page.reload();
      await page.getByRole("combobox", { name: "Lineup method" }).waitFor();
      assert.equal(await toggle("Allow Hone").count(), 0);
      assert.equal(await toggle("Hone+").count(), 0);
      assert.equal((await ranking.count()) + (await budget.count()), 0);
      access[grant] = true;
    }
    assert.equal(reads, requests);
  } finally {
    await page.unroute(api, mock);
    if (previous) await page.setViewportSize(previous);
  }
}
