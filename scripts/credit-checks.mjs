import assert from "node:assert/strict";

const month = "2026-12";
const old = "2026-11";
const now = Date.parse("2026-12-10T20:00:00Z") / 1000;
const account = "200000000000000001";
const balance = (player, bonus = 0) => ({
  plan: "regular",
  month,
  included: player ? 30 : 300,
  used: player ? 15 : 220,
  reserved: 6,
  available: (player ? 9 : 74) + bonus,
  grantBalance: bonus,
});
export function creditFixture(url, player) {
  const allowed = url.searchParams.get("team") !== "t2";
  const prior = url.searchParams.get("month") === old;
  const extra = url.searchParams.has("before");
  if (extra) {
    assert.equal(url.searchParams.get("month"), month);
    assert.equal(url.searchParams.get("before"), "2");
  }
  return {
    month: prior ? old : month,
    months: allowed ? [month, old] : [month],
    summary: {
      used: !allowed || prior ? 0 : balance(player).used,
      reserved: !allowed || prior ? 0 : 6,
      granted: prior ? 10 : 0,
    },
    balance: allowed
      ? balance(player, 10)
      : {
          plan: "none",
          month,
          included: 0,
          used: 0,
          reserved: 0,
          available: 0,
          grantBalance: 0,
        },
    entries: !allowed
      ? []
      : extra
        ? [
            {
              id: 1,
              at: now - 2 * 86400,
              feature: "dropIn",
              amount: 15,
              state: "released",
            },
          ]
        : prior
          ? [
              {
                id: 1,
                at: now - 30 * 86400,
                feature: null,
                state: "granted",
                amount: 10,
              },
            ]
          : [
              {
                id: 3,
                at: now,
                feature: "stickPuck",
                amount: 6,
                state: "reserved",
              },
              {
                id: 2,
                at: now - 86400,
                feature: player ? "dropIn" : "goalie",
                amount: 15,
                state: "used",
              },
            ],
    more: allowed && !prior && !extra,
  };
}
export async function checkUsage(page, player, path) {
  const block = page.locator(".extra-usage");
  await block
    .getByText(player ? "My credits" : "Team credits", { exact: true })
    .waitFor();
  // A player's link opens a view of the settings sheet; a team's page takes the focus.
  if (!player)
    await page
      .getByRole("heading", { name: "Extra Usage" })
      .and(page.locator(":focus"))
      .waitFor();
  assert.deepEqual(
    await block.locator("dd").allTextContents(),
    player ? ["19", "30", "15", "6", "10"] : ["84", "300", "220", "6", "10"],
  );
  assert.doesNotMatch(await block.textContent(), /\$|USD|OpenAI|Grant credits/);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${path}.png` });
  // The sheet of this block, not the settings sheet it may stand in.
  const dialog = page.getByRole("dialog", {
    name: /^(My activity|Team activity|Credit rates)$/,
  });
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  const activity = block.getByRole("button", { name: "Activity" });
  await activity.click();
  await dialog
    .getByText(player ? "Drop in" : "Goalie video", { exact: true })
    .waitFor();
  await dialog.getByText("Reserved 6 credits").waitFor();
  await dialog
    .getByText(`${player ? 15 : 220} credits used · 6 reserved`)
    .waitFor();
  assert.doesNotMatch(
    await dialog.textContent(),
    /\$|USD|OpenAI|Grant credits/,
  );
  await dialog.getByRole("button", { name: "Show more" }).click();
  await dialog.getByText("Returned 15 credits").waitFor();
  assert.equal(
    await dialog.getByRole("button", { name: "Show more" }).count(),
    0,
  );
  await page.screenshot({ path: `${path}-activity.png` });
  await dialog.getByRole("combobox", { name: "Usage month" }).click();
  await page.getByRole("option", { name: "November 2026" }).click();
  await dialog.getByText("Granted 10 credits").waitFor();
  await dialog.getByText("0 credits used · 10 granted").waitFor();
  await close.click();
  await dialog.waitFor({ state: "hidden" });
  await block.getByRole("button", { name: "Credit rates" }).click();
  await dialog.getByText("Stick and Puck").waitFor();
  if (!player) {
    await dialog.getByText("Basic scouting").waitFor();
    await dialog.getByText("1 credit per 5 min").waitFor();
  }
  await page.screenshot({ path: `${path}-rates.png` });
  await close.click();
  await dialog.waitFor({ state: "hidden" });
  if (player) {
    await block.getByRole("combobox", { name: "Usage team" }).click();
    await page.getByRole("option", { name: "Purple Team" }).click();
    await block.getByText(/No Credit ·/).waitFor();
    assert.deepEqual(await block.locator("dd").allTextContents(), [
      "0",
      "0",
      "0",
      "0",
      "0",
    ]);
    await activity.click();
    await dialog.getByText("No credit activity.").waitFor();
    await close.click();
  }
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
}

export async function checkGrants(page, origin, guild, path) {
  const url = `${origin}/api/platform/servers/${guild}/credits`;
  const player = {
    name: "Kim Lee",
    number: "19",
    userId: account,
    balance: balance(true),
  };
  const team = { id: "t1", name: "Blue Team", archived: 0 };
  const grants = [];
  let unavailable = false;
  let refused = false;
  await page.route(`${url}**`, async (route) => {
    const request = route.request();
    if (refused)
      return route.fulfill({ status: 404, json: { error: "Not found." } });
    if (request.method() === "POST") {
      assert.equal(request.headers()["x-csrf-token"], "fresh");
      const grant = request.postDataJSON();
      grants.push(grant);
      // Lose the acknowledgment once. The confirmation stays open for a safe retry.
      if (grants.length === 1)
        return route.fulfill({ status: 503, json: { error: "Try again." } });
      return route.fulfill({
        json: { status: grants.length === 2 ? "duplicate" : "granted" },
      });
    }
    const params = new URL(request.url()).searchParams;
    const extra = params.has("before");
    if (extra) {
      assert.equal(params.get("team"), team.id);
      assert.equal(params.get("month"), month);
      assert.equal(params.get("before"), "2");
    }
    return route.fulfill({
      json: {
        csrf: "fresh",
        teams: [team],
        report: {
          teamId: team.id,
          month,
          months: [month],
          balance: balance(false, grants.length >= 2 ? 42 : 0),
          players: [
            { ...player, balance: balance(true, grants.length >= 3 ? 20 : 0) },
          ],
          summary: {
            used: 235,
            reserved: 6,
            granted: grants.length >= 2 ? 42 : 0,
          },
          costs: {
            total: unavailable ? 14424001 : 14224001,
            openai: 14120001,
            anthropic: 0,
            staging: 104000,
            processing: unavailable ? 200000 : 0,
            fixed: 0,
            attempts: 0,
            recording: 0,
            held: 8100000,
            priced: unavailable,
            ...(unavailable && { analysisUnavailable: true }),
          },
          entries: [
            !extra
              ? {
                  id: 2,
                  at: now,
                  userId: null,
                  feature: "goalie",
                  state: "used",
                  amount: 15,
                  cost: 14120001,
                  held: null,
                  operatorId: null,
                }
              : {
                  id: 1,
                  at: now - 86400,
                  userId: account,
                  feature: "stickPuck",
                  state: "reserved",
                  amount: 6,
                  cost: null,
                  held: 8100000,
                  operatorId: null,
                },
          ],
          more: !extra,
        },
      },
    });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Server actions").click();
  await page
    .getByRole("menuitem", { name: "Extra Usage", exact: true })
    .click();
  await page.getByText("$14.224001", { exact: true }).waitFor();
  const total = page.getByText("Recorded total", { exact: true });
  await total.waitFor();
  await page.getByText("Upload estimate", { exact: true }).waitFor();
  assert.equal(await page.getByText("Fixed fees", { exact: true }).count(), 0);
  assert.equal(
    await page
      .getByText(/^(?:Film funding|Monthly limit|Reserve|Uncommitted)$/)
      .count(),
    0,
  );
  await button("Show more").click();
  await page.getByText("$8.10 on hold", { exact: false }).waitFor();
  const center = (row) =>
    row.evaluate((el) =>
      el.scrollIntoView({ block: "center", behavior: "instant" }),
    );
  await center(total);
  assert.ok(await total.isVisible());
  await page.screenshot({ path: `${path}.png` });
  const input = page.getByRole("spinbutton", { name: "Credits" });
  const dialog = page.getByRole("dialog");
  const confirm = dialog.getByRole("button", {
    name: "Grant credits",
    exact: true,
  });
  await button("Grant team credits").click();
  await input.fill("1.5");
  await button("Review grant").click();
  assert.equal(await input.getAttribute("aria-invalid"), "true");
  assert.equal(grants.length, 0);
  await input.fill("42");
  await button("Review grant").click();
  await dialog.getByText("Grant 42 credits to Blue Team?").waitFor();
  await confirm.click();
  await dialog.getByText("Try again.", { exact: false }).waitFor();
  await confirm.click();
  await page
    .locator(".credit-counts")
    .getByText("116", { exact: true })
    .waitFor();
  assert.deepEqual(grants[0], grants[1]);
  assert.equal(grants[0].userId, null);
  assert.equal(grants[0].amount, 42);
  assert.equal(grants[0].teamId, "t1");
  await button("Grant credits to Kim Lee #19").click();
  await input.fill("20");
  await page.screenshot({ path: `${path}-grant.png` });
  await button("Review grant").click();
  await dialog.getByText("Grant 20 credits to Kim Lee #19?").waitFor();
  await confirm.click();
  await page.getByText(/29 credits left/).waitFor();
  assert.equal(grants.length, 3);
  assert.equal(grants[2].userId, account);
  assert.equal(grants[2].amount, 20);
  assert.notEqual(grants[0].requestId, grants[2].requestId);
  const analysis = page.getByText("Video analysis", { exact: true });
  assert.equal(await analysis.count(), 0);
  unavailable = true;
  await page.evaluate(() =>
    window.dispatchEvent(new Event("visibilitychange")),
  );
  await analysis.waitFor();
  await page.getByText("Unavailable", { exact: true }).waitFor();
  await page.getByText("Fixed fees", { exact: true }).waitFor();
  await page.getByText("$14.424001", { exact: true }).waitFor();
  await center(analysis);
  await page.screenshot({ path: `${path}-unavailable.png` });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  refused = true;
  const denied = page.waitForResponse(
    (r) => r.url().startsWith(url) && r.status() === 404,
  );
  await page.evaluate(() =>
    window.dispatchEvent(new Event("visibilitychange")),
  );
  await denied;
  await page.getByText("Costs in USD").waitFor({ state: "hidden" });
  assert.equal(await button("Grant team credits").count(), 0);
  await page.getByRole("link", { name: "Server", exact: true }).click();
}
