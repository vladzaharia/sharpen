// @ts-check

import assert from "node:assert/strict";
import { isMutationId } from "../src/core/ledger.ts";
import { factorKeys, premiumFactor } from "../src/team/coaching/factors.ts";
import { assertLayerFits } from "./browser-media.mjs";
import { asSaid } from "./said.mjs";
import { staffProfile } from "./staff-fixture.mjs";

/** @typedef {import("../src/team/coaching/video-api").VideoOptions} VideoOptions */
/** @typedef {{page:import("playwright").Page, origin:string, guildId:string, team:{id:string,name:string}, screenshot:(name:string)=>Promise<void>}} Context */

/** Turning off new reviews still leaves recorded usage visible.
 * @param {string} teamId @param {boolean} processing
 * @returns {{usage:import("../src/team/coaching/video-api").VideoUsage,credits:import("../src/credits/catalog").TeamCredits,jobs:VideoOptions["jobs"]}}
 */
function usage(teamId, processing) {
  return {
    usage: {
      teamId,
      month: "2030-01",
      enabled: processing,
      upload: processing,
      livebarn: processing,
      used: { footageMinutes: 120, downloads: 4, downloadMinutes: 120 },
    },
    credits: {
      balance: {
        plan: "regular",
        month: "2030-01",
        included: 300,
        used: 38,
        reserved: 0,
        grantBalance: 0,
        available: 262,
      },
      kinds: [
        { feature: "game", used: 30, count: 2 },
        { feature: "scrimmage", used: 8, count: 2 },
      ],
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
    processing = false;
  const ids = new Set();
  const stale = "Settings changed. Refresh and try again.";
  let down = false;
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
      if (down) {
        down = false;
        return route.fulfill({ headers, status: 500, json: { error: "No" } });
      }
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
        ...(plus && usage(team.id, processing)),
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
  // The team's pane: beside the list on a wide screen, a sheet over it on a phone.
  const pane = page
    .getByRole("dialog", { name: team.name, exact: true })
    .or(page.getByRole("region", { name: team.name, exact: true }));
  const views = page.getByRole("radiogroup", { name: "Team sections" });
  /** @param {string} name */
  const view = async (name) => {
    const option = views.getByRole("radio", { name, exact: true });
    // The words are what a person presses; the radio under them is one pixel.
    await option.locator("xpath=..").click();
    await option.and(page.locator(":checked")).waitFor();
  };
  const plusView = views.getByRole("radio", { name: "Hone+", exact: true });
  const budget = page.getByRole("heading", {
    name: "Team credits",
    exact: true,
  });
  const sources = page.locator(".office-team__page").filter({
    has: page.getByRole("heading", { name: "Ranking sources", exact: true }),
  });
  const film = page.locator(".office-team__film");
  const ordinaryOnly = async () => {
    const premium =
      /Hone\+|Team credits|Video strengths|Opponent matchups|Recent analysis|Game film updated|LiveBarn/i;
    assert.equal(await toggle("Hone+").count(), 0);
    assert.equal(await plusView.count(), 0);
    assert.equal(await budget.count(), 0);
    assert.deepEqual(await page.getByText(premium).allTextContents(), []);
    assert.equal(await page.getByLabel(premium).count(), 0);
  };
  const back = async () => {
    const page_ = page.locator(".office-team__page");
    await pane.getByRole("button", { name: "Back", exact: true }).click();
    await page_.waitFor({ state: "hidden" });
  };
  await page.route(api, mock);
  try {
    await page.goto(`${origin}/teams/${team.id}?guild=${guildId}`);
    await view("Lineups");
    await ranking.waitFor();
    assert.ok(await toggle("Allow Hone").isChecked());
    assert.ok(await toggle("Team lineups").isChecked());
    assert.ok(await toggle("Match positions").isChecked());
    const method = page.getByRole("radiogroup", { name: "Lineup method" });
    assert.ok(
      await method
        .getByRole("radio", { name: "Hone", exact: true })
        .isChecked(),
    );
    await ordinaryOnly();
    await screenshot("team-hone-ordinary");
    await view("Team");
    await pane.getByRole("button", { name: /^History/ }).click();
    const history = page.getByRole("list", { name: "History" });
    await history.getByText("Roles changed").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("detail"), "history");
    await ordinaryOnly();
    await back();
    assert.equal(reads, 0);
    await view("Lineups");
    await ranking.click();
    await sources.getByRole("switch").first().waitFor();
    assert.equal(new URL(page.url()).searchParams.get("detail"), "sources");
    await page.goBack();
    await sources.waitFor({ state: "hidden" });
    await page.goForward();
    await sources.getByRole("switch").first().waitFor();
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
    await back();
    await flip("Allow Hone", false);
    assert.equal((await method.count()) + (await ranking.count()), 0);
    await ordinaryOnly();
    await flip("Allow Hone", true);
    await ranking.waitFor();
    await ordinaryOnly();

    // An explicit false grants the switch without exposing the team's credits.
    access.eligible = true;
    await page.reload();
    await view("Hone+");
    assert.ok(!(await toggle("Hone+").isChecked()));
    assert.equal(await budget.count(), 0);
    await flip("Hone+", true);
    await budget.waitFor();
    await view("Lineups");
    await ranking.click();
    await toggle("Video strengths").waitFor();
    assert.equal(await sources.getByRole("switch").count(), 6);
    assert.ok(!(await toggle("Time together").isChecked()));
    await flip("Video strengths", false);
    await flip("Opponent matchups", false);
    assert.deepEqual(disabled, ["chemistry", "video", "matchup"]);
    await assertLayerFits(pane, "Team ranking sources");
    await screenshot("team-ranking-sources");
    await back();

    // An ordinary edit must omit both hidden choices. Restore them on opt-in.
    await view("Hone+");
    await flip("Hone+", false);
    assert.equal(await budget.count(), 0);
    await view("Lineups");
    await ranking.click();
    await toggle("Time together").waitFor();
    assert.equal(await sources.getByRole("switch").count(), 4);
    await flip("Time together", true);
    assert.deepEqual(disabled, ["video", "matchup"]);
    await back();
    await view("Hone+");
    await flip("Hone+", true);
    await view("Lineups");
    await ranking.click();
    await toggle("Video strengths").waitFor();
    assert.ok(!(await toggle("Video strengths").isChecked()));
    assert.ok(!(await toggle("Opponent matchups").isChecked()));
    // A concurrent save wins. Refetch before a second edit.
    disabled.unshift("equalTime");
    revision++;
    await toggle("Scoring balance").click();
    await page.getByText(asSaid(stale, true), { exact: true }).waitFor();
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
    // A broken server is said as such, and the switch stays for another try.
    down = true;
    await toggle("Video strengths").click();
    await page.getByText("Sharpen is down", { exact: true }).waitFor();
    await sources
      .getByRole("switch", {
        name: "Video strengths",
        checked: true,
        disabled: false,
      })
      .waitFor();
    await back();

    const before = ids.size;
    // Keep the previous settings confirmation off the usage pictures.
    await page
      .getByRole("button", { name: "Dismiss", exact: true })
      .evaluateAll((buttons) => {
        for (const button of buttons)
          if (button instanceof HTMLButtonElement) button.click();
      });
    await view("Hone+");
    await film.getByText("Video analysis is off").waitFor();
    assert.equal(await film.getByText("Comes from").count(), 0);
    const refresh = film.getByRole("button", { name: "Refresh", exact: true });
    processing = true;
    await refresh.click();
    await film.getByText("Uploads and LiveBarn").waitFor();
    await film.getByText("Resets Fri Feb 1").waitFor();
    await film.getByText("262 left").waitFor();
    assert.doesNotMatch(
      (await film.textContent()) ?? "",
      /\$|USD|cost|budget|OpenAI|Anthropic/i,
    );
    const rows = await film
      .locator("dt")
      .evaluateAll((nodes) =>
        nodes.map((node) => [
          node.textContent,
          node.nextElementSibling?.textContent,
        ]),
      );
    assert.deepEqual(rows, [
      ["Game analysis2 games", "30"],
      ["Scrimmage2 games", "8"],
      ["Film", "120 min"],
      ["Comes from", "Uploads and LiveBarn"],
    ]);
    const recent = film.getByRole("list", { name: "Came in" });
    const entry = (await recent.textContent()) ?? "";
    assert.match(entry, /Basic scouting/);
    assert.match(entry, /Needs review/);
    assert.doesNotMatch((await film.textContent()) ?? "", /Private/);
    assert.equal(
      await film.locator("form, input, a, select, video, textarea").count(),
      0,
    );
    assert.equal(await film.getByRole("button").count(), 1);
    for (const { width, height } of [
      { width: 390, height: 844 },
      { width: 820, height: 1180 },
      { width: 1280, height: 900 },
    ]) {
      await page.setViewportSize({ width, height });
      await refresh.waitFor();
      // The pane is a sheet below 1100 and a region beside the list above it.
      const shape = page.getByRole(width >= 1100 ? "region" : "dialog", {
        name: team.name,
        exact: true,
      });
      await shape.waitFor();
      await assertLayerFits(shape, `Team usage at ${width}`);
      await screenshot(`team-hone-usage-${width}`);
    }
    if (previous) await page.setViewportSize(previous);
    await recent.scrollIntoViewIfNeeded();
    await screenshot("team-hone-recent");
    // Loss of eligibility must discard an open usage view even with a saved opt-in.
    access.eligible = false;
    await refresh.click();
    const changed = page.getByText("Team access changed", { exact: true });
    await changed.waitFor();
    assert.equal(await film.getByRole("meter").count(), 0);
    assert.equal(await recent.count(), 0);
    await page.getByRole("button", { name: "Refresh team" }).click();
    await plusView.waitFor({ state: "detached" });
    await budget.waitFor({ state: "detached" });
    await views.getByRole("radio", { name: "Team", exact: true }).waitFor();
    await ordinaryOnly();
    assert.equal(ids.size, before);

    access.eligible = true;
    await page.reload();
    await view("Hone+");
    await budget.waitFor();
    assert.ok(await toggle("Hone+").isChecked());
    await view("Lineups");
    await flip("Allow Hone", false);
    await view("Hone+");
    assert.ok(await toggle("Hone+").isDisabled());
    assert.equal(await budget.count(), 0);
    await view("Lineups");
    assert.equal(await ranking.count(), 0);
    await flip("Allow Hone", true);
    await view("Hone+");
    await budget.waitFor();
    assert.ok(await toggle("Hone+").isChecked());
    await view("Lineups");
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
      await method.waitFor();
      assert.equal(await toggle("Allow Hone").count(), 0);
      assert.equal(await toggle("Hone+").count(), 0);
      assert.equal(await plusView.count(), 0);
      assert.equal((await ranking.count()) + (await budget.count()), 0);
      access[grant] = true;
    }
    assert.equal(reads, requests);
  } finally {
    await page.unroute(api, mock);
    if (previous) await page.setViewportSize(previous);
  }
}
