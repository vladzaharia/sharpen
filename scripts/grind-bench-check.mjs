// The bench and the sheet the scanner opens over it share what is set on a pair.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { publicUrl } from "../src/hosts.ts";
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
    const person = state.skaters.find((s) => s.user_id === id);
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
          { id: "radius-1_2", generation: state.generation, remaining: 100 },
          { id: "radius-5_8", generation: 1, remaining: 100 },
        ],
      },
      profile: {
        discord_id: id,
        discord_name: person.name,
        person: { name: person.name, number: person.number },
        preferred_hollow: person.hollow_id,
        current_hollow: person.hollow_id,
        reservations: [person],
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
      reservations: state.skaters,
      walkups: [],
      walkIns: [],
      order: state.skaters.filter((s) => !s.completed_at).map((s) => s.user_id),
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
    await by("menuitem", item).click();
  };
  const enterCode = async () => {
    const typed = task("Enter code");
    await typed.getByRole("textbox").fill(code);
    await click("Look up", typed);
  };
  const pickHollow = async () => {
    await click("Hollow", front);
    const hollows = task("Hollow");
    // The sheet takes no press in the first moment it opens.
    await page.waitForTimeout(400);
    await hollows.getByRole("button", { name: /^5\/8/ }).first().click();
    await hollows.waitFor({ state: "hidden" });
  };
  const find = async () => {
    await more("Find player");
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
    enterCode,
    pickHollow,
    task,
    find,
  };
}

const checks = {
  async "a pair found keeps what is set on it"(t) {
    await t.pickHollow();
    await t.passes(t.front).fill("12");
    const sheet = t.task("Sam Chen");
    await (await t.find()).getByRole("button", { name: /Sam Chen/ }).click();
    await sheet.getByRole("button", { name: /^5\/8/, pressed: true }).waitFor();
    assert.equal(await t.passes(sheet).inputValue(), "12");
    await t.passes(sheet).fill("14");
    await t.click("Close", sheet);
    await sheet.waitFor({ state: "hidden" });
    assert.equal(await t.passes(t.front).inputValue(), "14");
    await (await t.find()).getByRole("button", { name: /Sam Chen/ }).click();
    await sheet.getByRole("button", { name: /^Sharpened/ }).click();
    await t.by("button", /^Confirm \d+ passes$/).click();
    await t.page.waitForTimeout(500);
    assert.equal(t.state.sent[0].hollow, "radius-5_8");
    assert.equal(t.state.sent[0].cyclesPerBlade, 14);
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
    await t.more("Enter code");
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
    await t.more("Scan");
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
    assert.equal(await t.page.getByText("Ring moved.").count(), 0);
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
