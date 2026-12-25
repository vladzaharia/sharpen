import assert from "node:assert/strict";
import { task } from "./mobile-browser-fixture.mjs";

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
const texts = async (rows) =>
  (await rows.allTextContents()).map((text) =>
    text.replace(/\s+/g, " ").trim(),
  );
export async function checkUsage(
  page,
  player,
  path,
  // What the band calls itself: in a side the title has said "Credits", and it names the team.
  named = player ? "Credits" : "Team credits",
) {
  const credits = page.locator(".hone-credits");
  const balance = credits.getByRole("region", { name: "Balance" });
  await balance.getByText(named, { exact: true }).waitFor();
  assert.deepEqual(
    await texts(balance.locator(".hone-credits__key li")),
    player
      ? ["9of 30", "6held", "15used", "+10extra"]
      : ["74of 300", "6held", "220used", "+10extra"],
  );
  assert.equal(
    await balance
      .locator(".hone-credits__big > .ui-roll > .sr-only")
      .textContent(),
    player ? "19" : "84",
  );
  await balance.getByText("Resets Jan 1").waitFor();
  const quiet = async (place) =>
    assert.doesNotMatch(
      await place.textContent(),
      /\$|USD|OpenAI|Grant credits/,
    );
  await quiet(credits);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${path}.png` });
  // The sheet of this block, not the settings sheet it may stand in.
  // A side from 1100 px, a sheet below it, a step inside either when a side is around it.
  const dialog = task(page, /^(History|All costs)$/);
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  const leave = async () => {
    const back = dialog.getByRole("button", { name: /^Back to / });
    await ((await back.count()) ? back : close).click();
    await dialog.waitFor({ state: "hidden" });
  };
  const history = credits.getByRole("button", { name: "History", exact: true });
  // Beside the page there is room for the month; elsewhere it opens over it.
  const beside = !(await history.isVisible());
  if (!beside) await history.click();
  const place = beside
    ? credits.getByRole("region", { name: "History" })
    : dialog;
  const month = place.locator(".hone-credits__month").filter({ visible: true });
  await month
    .getByText(player ? "15 of 30 used" : "220 of 300 used", { exact: true })
    .waitFor();
  const entries = place
    .locator(".hone-credits__rows > li")
    .filter({ visible: true });
  await entries
    .filter({ hasText: player ? "Drop-in" : "Goalie video" })
    .first()
    .waitFor();
  await entries.filter({ hasText: "held" }).first().waitFor();
  await quiet(place);
  const more = place.getByRole("button", { name: "Show more" });
  await more.click();
  await entries.filter({ hasText: "Returned" }).waitFor();
  assert.equal(await more.count(), 0);
  await page.screenshot({ path: `${path}-activity.png` });
  await place.getByRole("button", { name: "Month before" }).click();
  await month.getByRole("heading", { name: "November" }).waitFor();
  await entries.filter({ hasText: "+10" }).waitFor();
  if (!beside) await leave();
  const all = credits.getByRole("button", { name: "All costs", exact: true });
  const prices = (await all.count()) ? dialog : credits;
  if (prices === dialog) await all.click();
  await prices
    .locator(".hone-credits__price")
    .filter({ hasText: "Stick and Puck", visible: true })
    .first()
    .waitFor();
  if (!player)
    await prices
      .locator(".hone-credits__price")
      .filter({ hasText: "Goalie video", visible: true })
      .waitFor();
  await page.screenshot({ path: `${path}-rates.png` });
  if (prices === dialog) await leave();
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
  await button("Credits").click();
  await page.getByText("$14.22", { exact: true }).waitFor();
  // A team that is not archived has nothing beside its name.
  assert.doesNotMatch(await page.locator(".platform-bar").innerText(), /\d/);
  const precise = page.getByRole("switch", { name: "Exact amounts" });
  await precise.click();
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
  const dialog = page.getByRole("dialog", { name: /\?$/ });
  const confirm = dialog.getByRole("button", {
    name: "Grant credits",
    exact: true,
  });
  // Another person of the same team starts a grant of their own, beside the page.
  if (page.viewportSize().width >= 1100) {
    await button("Grant team credits").click();
    await input.fill("7");
    await button("Grant credits to Kim Lee #19").click();
    await page.locator(".layer-heading").getByText("Kim Lee #19").waitFor();
    assert.equal(await input.inputValue(), "");
    await button("Cancel").click();
    await input.waitFor({ state: "hidden" });
  }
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
  await page.locator(".platform-total", { hasText: "116 left" }).waitFor();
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
  await page
    .getByRole("table", { name: "Player credits" })
    .getByRole("row", { name: /Kim Lee #19 (Left )?29 / })
    .waitFor();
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
  await button("Back to the server").click();
}
