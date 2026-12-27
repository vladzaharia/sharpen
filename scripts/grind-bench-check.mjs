// The bench and the sheet the scanner opens over it share what is set on a pair.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { publicUrl } from "../src/hosts.ts";
import { chromium } from "./browsers.mjs";
import { asSaid } from "./said.mjs";
import { staffProfile } from "./staff-fixture.mjs";

const preview = new URL(
  process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794",
);
preview.hostname = "sharpen.localhost";
const fixture = JSON.parse(
  await readFile(
    new URL("../test/fixtures/dashboard.json", import.meta.url),
    "utf8",
  ),
);
const guild = "100000000000000002";
const code = "0123456789AB";
const zone = "America/Los_Angeles";
const grants = {
  administrator: false,
  operator: true,
  manager: false,
  scheduler: false,
};

async function bench(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 844 } });
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  const now = Math.floor(Date.now() / 1000);
  const session = {
    id: "100000000000000020",
    description: "Saturday skate",
    startsAt: now - 60,
    endsAt: now + 3600,
  };
  const state = {
    label: null,
    generation: 1,
    sent: [],
    act: (body) => {
      if (body.action === "profile-complete") state.finish(body.profileId);
      return { json: { saved: true, completedAt: now * 1000 } };
    },
  };
  state.skaters = ["Sam Chen", "Priya Shah"].map((name, i) => ({
    user_id: `10000000000000011${i}`,
    name,
    number: ["9", "41"][i],
    slot: 3 + i,
    hollow_id: "radius-1_2",
    hollow_change: 0,
    completed_at: null,
    outcome: null,
    session_id: session.id,
    description: session.description,
    session_starts_at: session.startsAt,
    starts_at: session.startsAt + (3 + i) * 300,
  }));
  state.walkIns = [];
  state.walkups = [];
  const jordan = {
    user_id: "100000000000000112",
    name: "Jordan Lee",
    number: "0",
    hollow_id: "radius-5_8",
    hollow_change: 0,
    completed_at: null,
  };
  state.walkIn = (more) => state.walkIns.push({ ...jordan, ...more });
  state.finishWalkIn = () =>
    state.walkups.push({
      ...state.walkIns.pop(),
      completed_at: now * 1000,
      created_at: now * 1000,
    });
  state.finish = (id) =>
    Object.assign(
      state.skaters.find((s) => s.user_id === id),
      {
        completed_at: now * 1000,
        outcome: "sharpened",
        actual_hollow_id: "radius-1_2",
        actual_cycles_per_blade: 6,
        actual_pairs: 1,
      },
    );
  state.reopen = () =>
    Object.assign(state.skaters[0], { completed_at: null, outcome: null });
  const servers = [{ id: guild, name: "North Shore", ...grants }];
  const json = (route, body) => route.fulfill({ json: body });
  await page.route("**/api/profile?*", (route) => {
    const id = new URL(route.request().url()).searchParams.get("id");
    if (!id) return staffProfile(route, ["sharpening"], grants);
    const person = [...state.skaters, ...state.walkIns, ...state.walkups].find(
      (s) => s.user_id === id,
    );
    if (!person) return route.fulfill({ status: 404, json: {} });
    // The player's own read can come after the list, still with the booking as it was.
    const booked = state.behind ?? person;
    return json(route, {
      guildId: guild,
      ...grants,
      enabledModules: ["sharpening"],
      timeZone: zone,
      csrf: fixture.csrf,
      hollows: fixture.hollows,
      equipment: {
        id: "blade",
        epoch: 1,
        cyclesPerBlade: 6,
        rings: [
          {
            id: "radius-1_2",
            generation: state.generation,
            remaining: state.remaining ?? 100,
          },
          { id: "radius-5_8", generation: 1, remaining: 100 },
        ],
      },
      profile: {
        discord_id: id,
        discord_name: person.name,
        name: person.name,
        person: { name: person.name, number: person.number },
        preferred_hollow: person.hollow_id,
        current_hollow: person.current ?? person.hollow_id,
        reservations: state.skaters.includes(person) ? [booked] : [],
        history: [],
      },
    });
  });
  await page.route("**/api/servers", (route) => json(route, { servers }));
  await page.route("**/api/apps", (route) =>
    json(route, {
      apps: [{ id: "sharpening", servers: [{ guildId: guild }] }],
    }),
  );
  await page.route("**/api/tours**", (route) =>
    json(route, { progress: {}, available: [], csrf: fixture.csrf }),
  );
  await page.route("**/api/sharpening-events**", (route) =>
    json(route, {
      operatorId: "100000000000000010",
      timeZone: zone,
      events: [session],
    }),
  );
  await page.route("**/api/event-roster**", (route) =>
    json(route, {
      ...session,
      timeZone: zone,
      slotMinutes: 5,
      capacity: 8,
      workOpen: true,
      status: "scheduled",
      offers: { sent: 0, reserved: 0, open: 0 },
      reservations: state.listed ?? state.skaters,
      walkups: state.walkups,
      walkIns: state.walkIns,
      order: [...(state.listed ?? state.skaters), ...state.walkIns]
        .filter((s) => !s.completed_at)
        // The server's order, where a case says it is not this one.
        .sort((a, b) => (a.place ?? 0) - (b.place ?? 0))
        .map((s) => s.user_id),
    }),
  );
  await page.route("**/api/label?*", (route) =>
    json(route, { guildId: guild }),
  );
  await page.route("**/api/label-details?*", (route) =>
    json(route, {
      guildId: guild,
      csrf: fixture.csrf,
      revision: 1,
      label: { code },
      profile_id: null,
      ...(state.label && { profile: { discord_id: state.label } }),
    }),
  );
  await page.route("**/api/profile-action**", (route) => {
    const body = route.request().postDataJSON();
    state.sent.push(body);
    const answer = state.act(body);
    return answer ? route.fulfill(answer) : route.abort();
  });
  const by = (role, name, scope = page) =>
    scope.getByRole(role, { name, exact: true });
  const click = (name, scope) => by("button", name, scope).click();
  // A sheet on a phone, a pane beside the page on a desktop.
  const task = (name) => by("dialog", name).or(by("region", name));
  const front = page.locator('[data-job^="pair-"][data-form="open"]');
  const passes = (scope) =>
    scope.getByLabel("Passes per blade", { exact: true });
  const refresh = () =>
    page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
    );
  const more = async (item) => {
    await click("More", front);
    // A sheet on a phone, a menu elsewhere.
    await by("menuitem", item).or(by("button", item)).first().click();
  };
  // The scanner: a tool beside the sidebar, in the bar on a phone.
  const scan = () =>
    by("button", "Scan").or(by("link", "Scan")).first().click();
  const enterCode = async () => {
    const typed = task("Enter code");
    await typed.getByRole("textbox").fill(code);
    await click("Look up", typed);
  };
  const pickHollow = async (name = /^5\/8/) => {
    // A desktop has the tiles open beside the pair.
    if (!(await by("button", "Change hollow", front).isVisible()))
      return front.getByRole("button", { name }).first().click();
    await click("Change hollow", front);
    const hollows = task(/’s hollow$/);
    // The sheet takes no press in the first moment it opens.
    await page.waitForTimeout(400);
    await hollows.getByRole("button", { name }).first().click();
    await hollows.waitFor({ state: "hidden" });
  };
  const find = async () => {
    const listed = by("link", "Find player").or(by("button", "Find player"));
    if (!(await listed.first().isVisible())) await click("Everything");
    await listed.first().click();
    return task("Find player");
  };
  await page.goto(publicUrl(`/apps/sharpening?guild=${guild}`, preview.origin));
  await passes(front).waitFor();
  return {
    page,
    state,
    failures,
    now,
    by,
    click,
    front,
    passes,
    refresh,
    more,
    scan,
    enterCode,
    pickHollow,
    task,
    find,
  };
}

/** A Walk-in first in the server's order, between the two reservations in time. */
async function walkInBetween(t) {
  t.state.skaters[1].place = 2;
  t.state.walkIn({ place: 1 });
  t.state.act = (body) => {
    if (body.action === "profile-sharpen") t.state.finishWalkIn();
    else t.state.finish(body.profileId);
    return { json: { saved: true, completedAt: t.now * 1000 } };
  };
  await t.refresh();
}

const checks = {
  async "Find stands beside the bench and a reload keeps both"(t) {
    const bench = await t.page.locator("main").elementHandle();
    await t.page.evaluate(() => window.scrollTo(0, 120));
    const y = await t.page.evaluate(() => window.scrollY);
    const box = (await t.find()).getByRole("searchbox");
    await box.fill("Sam");
    assert.equal(await bench.evaluate((node) => node.isConnected), true);
    assert.equal(await t.page.evaluate(() => window.scrollY), y);
    assert.match(t.page.url(), /side=find/);
    await t.page.reload();
    await box.waitFor();
    await t.passes(t.front).waitFor();
    // Typed words are nothing to discard.
    await box.fill("Sam");
    await t.click("Close", t.task("Find player"));
    await box.waitFor({ state: "hidden" });
    assert.doesNotMatch(t.page.url(), /side=/);
  },
  async "a pair found keeps what is set on it"(t) {
    await t.pickHollow();
    await t.passes(t.front).fill("12");
    const sheet = t.task("Sam Chen");
    await (await t.find()).getByRole("button", { name: /Sam Chen/ }).click();
    await sheet
      .locator(".grind-pair__cut strong")
      .filter({ hasText: /^5\/8/ })
      .waitFor();
    assert.equal(await t.passes(sheet).inputValue(), "12");
    await t.passes(sheet).fill("14");
    await t.click("Close", sheet);
    await sheet.waitFor({ state: "hidden" });
    assert.equal(await t.passes(t.front).inputValue(), "14");
    await (await t.find()).getByRole("button", { name: /Sam Chen/ }).click();
    // The sheet takes no press in the first moment it opens.
    await sheet.getByRole("button", { name: /^Sharpened/ }).waitFor();
    await t.page.waitForTimeout(400);
    await sheet.getByRole("button", { name: /^Sharpened/ }).click();
    await t.page.waitForTimeout(500);
    assert.equal(t.state.sent[0].hollow, "radius-5_8");
    assert.equal(t.state.sent[0].cyclesPerBlade, 14);
  },
  async "a pair just sharpened is never said to have changed"(t) {
    await t.page.evaluate(() => {
      window.said = [];
      new MutationObserver(() => {
        if (document.body.innerText.includes("reservation changed"))
          window.said.push("changed");
      }).observe(document.body, { childList: true, subtree: true });
    });
    // The player is read as done while the list still has the pair waiting.
    t.state.listed = t.state.skaters.map((skater) => ({ ...skater }));
    const read = t.page.waitForResponse(
      async (response) =>
        response.url().includes("/api/profile?") &&
        (await response.text()).includes('"outcome":"sharpened"'),
    );
    await t.click("Sharpened", t.front);
    await t.page.locator(".grind-bench__sparks").waitFor({ state: "attached" });
    await read;
    await t.page.waitForTimeout(300);
    t.state.listed = undefined;
    await t.refresh();
    await t.front.getByText("Priya Shah").first().waitFor();
    assert.deepEqual(await t.page.evaluate(() => window.said), []);
  },
  async "what was just recorded comes in at the foot and stays there"(t) {
    if (t.page.viewportSize().width > 390) return;
    const rest = await t.page.evaluate(() => {
      window.places = [];
      const look = () => {
        const strip = document.querySelector(".toast-viewport");
        if (strip?.querySelector(".toast"))
          window.places.push(Math.round(strip.getBoundingClientRect().bottom));
        requestAnimationFrame(look);
      };
      look();
      return Math.round(
        document.querySelector("[data-receipts]").getBoundingClientRect()
          .bottom,
      );
    });
    await t.click("Sharpened", t.front);
    await t.front.getByText("Priya Shah").first().waitFor();
    // The pair that left is gone from the page, so the change is over.
    await t.page
      .locator(".grind-bench__pair")
      .nth(1)
      .waitFor({ state: "detached" });
    await t.page.locator(".toast-undo").waitFor();
    assert.deepEqual(
      [...new Set(await t.page.evaluate(() => window.places))],
      [rest],
    );
  },
  async "a reservation moved before the press is said"(t) {
    t.state.behind = { ...t.state.skaters[0] };
    t.state.skaters[0].starts_at += 300;
    t.state.skaters[0].slot += 5;
    await t.refresh();
    await t.front.getByText("This reservation changed").waitFor();
    assert.equal(
      await t.by("button", "Sharpened", t.front).getAttribute("aria-disabled"),
      "true",
    );
  },
  async "a booked hollow change says its extra passes"(t) {
    // Books 5/8" and skates on 1/2".
    Object.assign(t.state.skaters[0], {
      hollow_id: "radius-5_8",
      hollow_change: 1,
      current: "radius-1_2",
    });
    await t.page.reload();
    await t.front
      .getByText(/Hollow change needs 10 passes/)
      .waitFor({ timeout: 5000 });
    await t.front.locator("s").waitFor({ timeout: 5000 });
    assert.equal(await t.passes(t.front).inputValue(), "10");
  },
  // At the desk the review is beside the camera, so the presses in between
  // never pass through the camera's own panel.
  async "Code pressed as soon as a pair is saved opens at once"(t) {
    await walkInBetween(t);
    t.state.label = t.state.skaters[0].user_id;
    await t.scan();
    await t.click("Code");
    await t.enterCode();
    await t.click("Sharpened", t.task("Sam Chen"));
    await t.page.locator(".grind-scan__ran").waitFor();
    await t.click("Code");
    await t.task("Enter code").waitFor();
  },
  async "a waiting Walk-in is next after a label"(t) {
    await walkInBetween(t);
    t.state.label = t.state.skaters[0].user_id;
    await t.scan();
    await t.click("Code");
    await t.enterCode();
    await t.click("Sharpened", t.task("Sam Chen"));
    const card = t.page.locator(".grind-scan__how");
    await card.getByText("1 of 3 done").waitFor({ timeout: 5000 });
    await card.getByText("Jordan Lee").waitFor({ timeout: 5000 });
  },
  async "a Walk-in recorded from its label is counted"(t) {
    await walkInBetween(t);
    t.state.label = t.state.walkIns[0].user_id;
    await t.scan();
    await t.click("Code");
    await t.enterCode();
    await t.click("Sharpened", t.task("Jordan Lee"));
    const card = t.page.locator(".grind-scan__how");
    await card.getByText("1 of 3 done").waitFor({ timeout: 5000 });
    await card.getByText("Sam Chen").waitFor({ timeout: 5000 });
  },
  async "an Undo without a signal can be tried again"(t) {
    let lost = true;
    t.state.act = (body) => {
      if (body.action !== "profile-undo") t.state.finish(body.profileId);
      else if (lost) return null;
      return { json: { saved: true, completedAt: t.now * 1000 } };
    };
    const undone = async () => {
      lost = true;
      await t.click("Undo");
      const again = t.page
        .locator(".toast-undo")
        .filter({ hasText: "Try again" });
      await again.waitFor({ timeout: 5000 });
      lost = false;
      await again.click();
      await again.waitFor({ state: "hidden" });
      const [first, second] = t.state.sent.slice(-2);
      assert.equal(second.action, "profile-undo");
      assert.deepEqual(second, first);
    };
    await t.click("Sharpened", t.front);
    await undone();
    t.state.label = t.state.skaters[1].user_id;
    await t.scan();
    await t.click("Code");
    await t.enterCode();
    await t.click("Sharpened", t.task("Priya Shah"));
    await undone();
  },
  async "a Walk-in who has the hollow picked takes the usual passes"(t) {
    for (const skater of t.state.skaters) t.state.finish(skater.user_id);
    t.state.walkIn({ hollow_change: 1, current: "radius-1_2" });
    await t.refresh();
    await t.front.getByText("Jordan Lee").first().waitFor();
    await t.pickHollow(/^1\/2/);
    // A pair just finished is still leaving the bench, its form switched off.
    const passes = t.passes(t.front).and(t.page.locator(":enabled"));
    assert.equal(await passes.inputValue(), "6");
  },
  async "a record lost on the pair page is not saved on the bench"(t) {
    // Beside the bench, the pane leaves the record to the bench's own button.
    if (t.page.viewportSize().width > 390) return;
    t.state.act = () => null;
    await t.more("Sam Chen’s pair");
    const page = t.task("Sam Chen");
    await t.by("button", "Sharpened", page).click();
    await page.getByText("Couldn’t save", { exact: true }).waitFor();
    await t.click("Close", page);
    await page.waitFor({ state: "hidden" });
    await t.front.getByText("Couldn’t save").waitFor({ timeout: 5000 });
    await t.by("button", "Try again", t.front).click();
    await t.page.waitForTimeout(300);
    assert.equal(t.state.sent.length, 2);
    assert.deepEqual(t.state.sent[1], t.state.sent[0]);
  },
  async "a lost removal is not kept for the player added again"(t) {
    for (const skater of t.state.skaters) t.state.finish(skater.user_id);
    t.state.walkIn();
    await t.refresh();
    await t.front.getByText("Jordan Lee").first().waitFor();
    t.state.act = () => null;
    await t.more("Take off the bench");
    await t.click("Take off the bench", t.page.getByRole("dialog"));
    await t.front.getByText("Couldn’t save").waitFor();
    const gone = t.state.walkIns.pop();
    await t.refresh();
    await t.page.getByText("All pairs done", { exact: true }).waitFor();
    t.state.walkIns.push(gone);
    await t.refresh();
    await t.front.getByText("Jordan Lee").first().waitFor();
    assert.equal(await t.front.getByText("Couldn’t save").count(), 0);
  },
  async "a finished pair is listed at its time"(t) {
    t.state.finish(t.state.skaters[1].user_id);
    await t.refresh();
    const said = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hour: "numeric",
      minute: "2-digit",
    })
      .format(t.now * 1000)
      .split(/\s/)[0];
    const row = (await t.find()).getByRole("button", { name: /Priya Shah/ });
    await row.getByText(`Done ${said}`).waitFor();
  },
  async "assigning a label without a signal says so"(t) {
    t.state.act = () => null;
    await t.scan();
    await t.click("Code");
    await t.enterCode();
    await t.click("Assign label");
    const task = t.task("Assign label");
    await task.getByRole("button", { name: /Sam Chen/ }).waitFor();
    await t.page.context().setOffline(true);
    await task.getByRole("button", { name: /Sam Chen/ }).click();
    await task.getByRole("alert").waitFor({ timeout: 5000 });
    assert.equal(await t.by("button", "Close", task).isDisabled(), false);
    await t.page.context().setOffline(false);
  },
  async "a refused Undo at the camera leads back to the pair"(t) {
    let refusal = "Too late to undo.";
    t.state.act = (body) => {
      if (body.action === "profile-undo")
        return { status: 409, json: { error: refusal } };
      t.state.finish(body.profileId);
      return { json: { saved: true, completedAt: t.now * 1000 } };
    };
    t.state.label = t.state.skaters[0].user_id;
    const record = async (name) => {
      await t.click("Code");
      await t.enterCode();
      await t.click("Sharpened", t.task(name));
      await t.click("Undo");
    };
    await t.scan();
    await record("Sam Chen");
    await t.click("Open");
    const receipt = t.task("Sam Chen’s receipt");
    await receipt.waitFor();
    await t.click("Close", receipt);
    await receipt.waitFor({ state: "hidden" });
    refusal = "Undo is closed.";
    t.state.label = t.state.skaters[1].user_id;
    await record("Priya Shah");
    await t.task("Correct Priya Shah").waitFor();
  },
  async "taking the new ring forgets the refused write"(t) {
    t.state.act = () => {
      t.state.generation = 2;
      return { status: 409, json: { error: "Ring moved." } };
    };
    await t.click("Sharpened", t.front);
    await t.click("Use current ring", t.front);
    await t.page.waitForTimeout(300);
    assert.equal(await t.page.getByText(asSaid("Ring moved.")).count(), 0);
  },
  async "a ring with too few cycles is said and can still be used"(t) {
    t.state.remaining = 6;
    await t.page.route("**/api/dashboard?*", (route) =>
      route.fulfill({ json: fixture }),
    );
    await t.page.reload();
    await t.front.getByText("6 cycles left, 12 needed").waitFor();
    await t.by("button", "Replace ring", t.front).waitFor();
    assert.equal(
      await t.by("button", "Sharpened", t.front).getAttribute("aria-disabled"),
      null,
    );
  },
  async "a record undone elsewhere is not tried again"(t) {
    t.state.act = (body) => {
      t.state.finish(body.profileId);
      return null;
    };
    await t.click("Sharpened", t.front);
    await t.by("button", "Try again", t.front).waitFor();
    await t.refresh();
    await t.page
      .getByRole("button", { name: /1 done/ })
      .first()
      .waitFor();
    t.state.reopen();
    await t.refresh();
    await t.page
      .getByRole("button", { name: /1 done/ })
      .first()
      .waitFor({ state: "hidden" });
    const strip = t.page.getByRole("button", { name: /Sam Chen/ }).first();
    // The bench may show the pairs closed, with the one to take back among them.
    await strip.or(t.front).first().waitFor();
    if (!(await t.front.count())) await strip.click();
    await t.by("button", "Sharpened", t.front).waitFor({ timeout: 5000 });
    assert.equal(await t.by("button", "Try again", t.front).count(), 0);
  },
};

const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
  ],
});
const failed = [];
try {
  const only = process.argv[2];
  for (const width of [390, 1280])
    for (const [name, check] of Object.entries(checks)) {
      if (only && !name.includes(only)) continue;
      const t = await bench(browser, width);
      t.page.setDefaultTimeout(10_000);
      try {
        await check(t);
        assert.deepEqual(t.failures, []);
        console.log(`ok ${width} ${name}`);
      } catch (error) {
        failed.push(name);
        if (process.env.SHOTS)
          await t.page.screenshot({
            path: `${process.env.SHOTS}/${width}-${failed.length}.png`,
          });
        console.log(`FAIL ${width} ${name}: ${error.message.slice(0, 600)}`);
      }
      await t.page.close();
    }
} finally {
  await browser.close();
}
assert.equal(failed.length, 0, "bench checks failed");
