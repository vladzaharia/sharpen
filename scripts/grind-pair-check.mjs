// One pair, from its label to its receipt: how it is opened, what is counted, refused and asked.
// Kept elsewhere: a lost record tried again with the same request, a corrected
// hollow asked about, and a moved reservation are in scan-browser-check; the draft shared with the bench is in
// grind-bench-check; the ring's own ledger is in grind-stock-check.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Resvg } from "@resvg/resvg-js";
import { publicUrl } from "../src/hosts.ts";
import { labelSvg } from "../src/labels.ts";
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
const zone = "America/Los_Angeles";
const HALF = "radius-1_2";
const FIVE = "radius-5_8";
const PHONE = 390;
const DESKTOP = 1280;
const HEIGHT = 900;
const grants = {
  administrator: false,
  operator: true,
  manager: false,
  scheduler: false,
};
/** One label each, by the last letter of its code. */
const people = {
  sam: { id: "100000000000000110", name: "Germaine", number: "00" },
  priya: { id: "100000000000000111", name: "Nat", number: "41" },
  jordan: { id: "100000000000000112", name: "Miigwan", number: "0" },
  namesake: { id: "100000000000000113", name: "Germaine", number: "9" },
  alex: { id: "100000000000000114", name: "Shoresy", number: "69" },
};
const codes = {
  sam: "0123456789AA",
  priya: "0123456789AB",
  alex: "0123456789AC",
};

async function rink(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: HEIGHT } });
  page.setDefaultTimeout(10_000);
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  const now = Math.floor(Date.now() / 1000);
  const session = {
    id: "100000000000000020",
    description: "Saturday skate",
    startsAt: now - 60,
    endsAt: now + 3600,
  };
  const later = {
    id: "100000000000000021",
    description: "Late skate",
    startsAt: now + 1800,
    endsAt: now + 5400,
  };
  const booking = (person, slot, more) => ({
    user_id: person.id,
    name: person.name,
    number: person.number,
    slot,
    hollow_id: HALF,
    hollow_change: 0,
    completed_at: null,
    outcome: null,
    session_id: session.id,
    description: session.description,
    session_starts_at: session.startsAt,
    starts_at: session.startsAt + slot * 300,
    ...more,
  });
  const state = {
    operator: true,
    generation: 5,
    remaining: 155,
    unread: false,
    sent: [],
    walkups: [],
    history: {},
    team: { [people.alex.id]: "Ice Owls" },
    hollows: {
      [people.sam.id]: { preferred: HALF, current: FIVE },
      [people.priya.id]: { preferred: HALF, current: HALF },
      [people.jordan.id]: { preferred: HALF, current: HALF },
      [people.namesake.id]: { preferred: HALF, current: HALF },
      [people.alex.id]: { preferred: FIVE, current: null },
    },
    // Not in the order of their slots.
    bookings: [
      booking(people.namesake, 6),
      booking(people.priya, 4),
      booking(people.sam, 3, { hollow_change: 1 }),
      booking(people.jordan, 5),
    ],
  };
  const booked = (person) =>
    state.bookings.find(({ user_id }) => user_id === person.id);
  const finish = (person, passes, hollow = HALF) =>
    Object.assign(booked(person), {
      completed_at: now * 1000,
      outcome: passes ? "sharpened" : "not-sharpened",
      actual_hollow_id: passes ? hollow : null,
      actual_cycles_per_blade: passes,
      actual_pairs: passes ? 1 : 0,
    });
  const personOf = (id) =>
    Object.values(people).find((person) => person.id === id);
  const profileOf = (id) => ({
    discord_id: id,
    discord_name: `${personOf(id).name.split(" ")[0].toLowerCase()}.${personOf(id).number}`,
    name: personOf(id).name,
    person: { name: personOf(id).name, number: personOf(id).number },
    team_name: state.team[id] ?? null,
    preferred_hollow: state.hollows[id].preferred,
    current_hollow: state.hollows[id].current,
    reservations: state.bookings.filter(({ user_id }) => user_id === id),
    history: state.history[id] ?? [],
  });
  /** What the server makes of a write it takes. */
  state.act = (body) => {
    const person = personOf(body.profileId);
    if (body.action === "profile-hollows") {
      state.hollows[person.id] = {
        preferred: body.preferredHollow,
        current: body.currentHollow,
      };
      return { json: { saved: true, profile: profileOf(person.id) } };
    }
    if (body.action === "profile-complete")
      finish(person, body.cyclesPerBlade, body.hollow);
    if (body.action === "profile-sharpen")
      state.history[person.id] = [
        {
          id: "walk-in",
          session_id: body.eventId ?? "manual:1",
          description: "Walk-in",
          created_at: now * 1000,
          hollow_id: body.hollow,
          passes_per_blade: body.cyclesPerBlade,
          pairs: 1,
          cycles: body.cyclesPerBlade * 2,
        },
      ];
    return { json: { saved: true, completedAt: now * 1000 } };
  };
  const json = (route, body) => route.fulfill({ json: body });
  await page.route("**/api/profile?*", (route) => {
    const id = new URL(route.request().url()).searchParams.get("id");
    if (!id) return staffProfile(route, ["sharpening"], grants);
    if (state.unread)
      return route.fulfill({ status: 503, json: { error: "Unavailable." } });
    return json(route, {
      guildId: guild,
      ...grants,
      operator: state.operator,
      enabledModules: ["sharpening"],
      timeZone: zone,
      csrf: fixture.csrf,
      hollows: fixture.hollows,
      equipment: {
        id: "blade",
        epoch: 1,
        cyclesPerBlade: 6,
        rings: [
          { id: HALF, generation: state.generation, remaining: 155 },
          { id: FIVE, generation: state.generation, remaining: 155 },
        ].map((ring) => ({ ...ring, remaining: state.remaining })),
      },
      profile: profileOf(id),
    });
  });
  await page.route("**/api/profiles?*", (route) => {
    const { searchParams } = new URL(route.request().url());
    const q = (searchParams.get("q") ?? "").toLowerCase();
    const number = searchParams.get("number");
    const profiles = Object.values(people)
      .filter((person) =>
        number
          ? person.number === number
          : `${person.name} ${state.team[person.id] ?? ""}`
              .toLowerCase()
              .includes(q),
      )
      .map(({ id }) => profileOf(id));
    return json(route, {
      guildId: guild,
      csrf: fixture.csrf,
      hollows: fixture.hollows,
      sync: null,
      total: profiles.length,
      profiles,
    });
  });
  await page.route("**/api/servers", (route) =>
    json(route, { servers: [{ id: guild, name: "North Shore", ...grants }] }),
  );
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
      events: [session, later],
    }),
  );
  await page.route("**/api/event-roster**", (route) => {
    const here =
      new URL(route.request().url()).searchParams.get("event") === session.id;
    return json(route, {
      ...(here ? session : later),
      timeZone: zone,
      slotMinutes: 5,
      capacity: 8,
      workOpen: true,
      status: "scheduled",
      offers: { sent: 0, reserved: 0, open: 0 },
      reservations: here ? state.bookings : [],
      walkups: here ? state.walkups : [],
      walkIns: [],
      order: here
        ? state.bookings.filter((b) => !b.completed_at).map((b) => b.user_id)
        : [],
    });
  });
  const codeOf = (route) =>
    new URL(route.request().url()).searchParams.get("code");
  await page.route("**/api/label?*", (route) =>
    json(route, { guildId: guild }),
  );
  await page.route("**/api/label-details?*", (route) => {
    const code = codeOf(route);
    const [who] = Object.entries(codes).find(([, value]) => value === code);
    return json(route, {
      guildId: guild,
      csrf: fixture.csrf,
      revision: 1,
      label: { code },
      profile_id: people[who].id,
      profile: { discord_id: people[who].id },
    });
  });
  await page.route("**/api/profile-action**", async (route) => {
    const body = route.request().postDataJSON();
    state.sent.push(body);
    const answer = await state.act(body);
    return answer ? route.fulfill(answer) : route.abort();
  });
  const by = (role, name, scope = page) =>
    scope.getByRole(role, { name, exact: true });
  const click = (name, scope) => by("button", name, scope).click();
  // A sheet on a phone, a pane beside the page on a desktop.
  const task = (name) => by("dialog", name).or(by("region", name));
  const go = (path, search = {}) =>
    page.goto(
      publicUrl(
        `${path}?${new URLSearchParams({ guild, ...search })}`,
        preview.origin,
      ),
    );
  const t = {
    page,
    width,
    state,
    failures,
    session,
    later,
    people,
    booked,
    finish,
    by,
    click,
    task,
    go,
    passes: (scope) => scope.getByLabel("Passes per blade", { exact: true }),
    /** Another hollow than the player's stands behind "Hollow". */
    async pick(scope, name) {
      await click("Hollow", scope);
      await scope.getByRole("button", { name, pressed: false }).first().click();
    },
    refresh: () =>
      page.evaluate(() =>
        document.dispatchEvent(
          new Event("visibilitychange", { bubbles: true }),
        ),
      ),
    /** The label's own address, for a session or for a Walk-in. */
    async label(who, target = "Session") {
      await go(`/s/${codes[who]}`);
      const form = by("form", "Open label");
      await by("radio", target, form).check();
      await click("Open label", form);
      return task(people[who].name);
    },
    /** The pair opened over its bench. */
    async over(who) {
      await go("/apps/sharpening", {
        event: session.id,
        reservation: people[who].id,
      });
      const pair = task(people[who].name);
      await t.passes(pair).waitFor();
      return pair;
    },
    /** Answers wait until they are let go. */
    hold() {
      const act = state.act;
      let release;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      state.act = async (body) => {
        await gate;
        return act(body);
      };
      return release;
    },
    async fits(scope) {
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      );
      assert(wide, "the page is wider than the screen");
      const size = page.viewportSize();
      // It may still be rising to its place.
      await page.waitForFunction(
        ([node, height]) => node.getBoundingClientRect().bottom <= height + 1,
        [await scope.elementHandle(), size.height],
      );
      const box = await scope.boundingBox();
      assert(box.x >= 0 && box.x + box.width <= size.width + 1);
    },
    shot: (name) =>
      process.env.SHARPEN_SCREENSHOTS &&
      page.screenshot({
        path: `${process.env.SHARPEN_SCREENSHOTS}/pair-${name}-${width}.png`,
      }),
  };
  return t;
}

/** A camera that sees whatever `window.testQr` says. */
const camera = () => {
  class Detector {
    static async getSupportedFormats() {
      return ["qr_code"];
    }
    async detect() {
      return window.testQr ? [{ rawValue: window.testQr }] : [];
    }
  }
  Object.defineProperty(globalThis, "BarcodeDetector", {
    value: Detector,
    configurable: true,
  });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 390;
        canvas.height = 844;
        const context = canvas.getContext("2d");
        const stream = canvas.captureStream(10);
        const paint = () => {
          if (!stream.active) return;
          context.fillRect(0, 0, canvas.width, canvas.height);
          requestAnimationFrame(paint);
        };
        requestAnimationFrame(paint);
        window.testCamera = stream;
        return stream;
      },
    },
  });
};

/** One pair sharpened before today, for the history. */
function earlier(t) {
  t.state.history[t.people.sam.id] = [
    {
      id: "before",
      session_id: "earlier",
      description: "Saturday skate",
      created_at: Date.now(),
      hollow_id: FIVE,
      passes_per_blade: 9,
      pairs: 1,
      cycles: 18,
    },
  ];
}

const checks = {
  async "a label's address asks what it is for"(t) {
    await t.go(`/s/${codes.sam}`);
    const form = t.by("form", "Open label");
    // Asked before it is opened: a session or a Walk-in, and which session.
    await form.getByText("Walk-in", { exact: true }).waitFor();
    assert.deepEqual(
      await form
        .getByRole("combobox", { name: "Session" })
        .locator("option")
        .evaluateAll((all) => all.map((o) => o.textContent.split(",")[0])),
      ["Saturday skate", "Late skate"],
    );
    await t.click("Open label", form);
    const pair = t.task("Germaine");
    // The pair says whose it is: the slot and the number tell two of a name apart.
    await pair.getByText(/^Slot 4,/).waitFor();
    await pair.getByText("#00", { exact: true }).waitFor();
    await t.shot("label");
  },
  async "a booked pair starts from what was booked"(t) {
    const pair = await t.label("sam");
    // The booked hollow is set. A change of hollow starts at ten passes, two cycles each.
    await pair
      .locator(".grind-pair__cut strong")
      .filter({ hasText: /^1\/2/ })
      .waitFor();
    assert.equal(await t.passes(pair).inputValue(), "10");
    await pair.getByText("20 cycles").first().waitFor();
    // What the player prefers and what is on the blades now are both told.
    const change = t.by("button", "Change Germaine’s hollows", pair);
    // Its word stays in one piece beside a long name.
    const lines = await change.evaluate((node) => {
      const word = document.createRange();
      word.selectNodeContents(node);
      return new Set([...word.getClientRects()].map(({ top }) => top)).size;
    });
    assert.equal(lines, 1);
    await change.click();
    for (const [name, hollow] of [
      ["Preferred", /1\/2/],
      ["Current", /5\/8/],
    ])
      await t
        .by("group", name, pair)
        .getByRole("button", { name: hollow, pressed: true })
        .first()
        .waitFor();
    // The buttons are on the screen, on the narrowest phone too.
    await t.fits(pair);
    if (t.width === PHONE) {
      await t.page.setViewportSize({ width: 320, height: 640 });
      // Layers take the new height when the page hears of it, which is after the resize.
      await t.page.waitForFunction(
        () =>
          document.documentElement.style.getPropertyValue("--layer-height") ===
          "640px",
      );
      await t.fits(pair);
      await t.shot("narrow");
    }
    const main = await t.by("button", "Sharpened", pair).boundingBox();
    assert(main.y + main.height <= t.page.viewportSize().height);
  },
  async "a record says what was done, and goes back to the bench"(t) {
    const pair = await t.label("sam");
    await t.passes(pair).fill("13");
    // Twice the passes come off the ring, and what is left is said.
    await pair.getByText("26 cycles").first().waitFor();
    await pair.getByText("129 left after").waitFor();
    // The number of passes belongs to the hollow it was set for.
    await t.pick(pair, /^5\/8/);
    assert.equal(await t.passes(pair).inputValue(), "10");
    await t.passes(pair).fill("13");
    // Another hollow than the one booked is named on the button, which records at once.
    assert.equal(await t.by("button", "Sharpened", pair).count(), 0);
    await t.click("Sharpened at 5/8″", pair);
    await pair.waitFor({ state: "hidden" });
    const [sent] = t.state.sent;
    // The server is told what the sharpener saw, so that it can refuse what has moved.
    assert.deepEqual(
      {
        action: sent.action,
        sessionId: sent.sessionId,
        slot: sent.slot,
        hollow: sent.hollow,
        booked: sent.expectedBookedHollow,
        completed: sent.expectedCompletedAt,
        ring: sent.ringGeneration,
        passes: sent.cyclesPerBlade,
        asked: sent.hollowChangeConfirmed,
      },
      {
        action: "profile-complete",
        sessionId: t.session.id,
        slot: 3,
        hollow: FIVE,
        booked: HALF,
        completed: null,
        ring: 5,
        passes: 13,
        asked: true,
      },
    );
    // Back at that session's bench, where the pair is counted done with what was cut.
    await t.page.waitForURL(
      (url) =>
        url.pathname === "/" && url.searchParams.get("event") === t.session.id,
    );
    await t.page
      .getByRole("button", { name: /1 done/ })
      .first()
      .click();
    await t.page.getByText("1/4", { exact: true }).first().waitFor();
    await t.page
      .getByText(/13 passes, was 1\/2/)
      .filter({ visible: true })
      .first()
      .waitFor();
    await t.shot("done");
  },
  async "a finished pair opens its receipt"(t) {
    t.finish(t.people.sam, 10);
    await t.label("sam");
    const receipt = t.task("Germaine’s receipt");
    const rows = receipt.getByRole("definition");
    await receipt.getByText("Recorded at").waitFor();
    await rows.filter({ hasText: /^20 cycles/ }).waitFor();
    await rows.filter({ hasText: /^10/ }).first().waitFor();
    // Nothing there records it again, and reading it writes nothing.
    assert.equal(await t.by("button", "Sharpened", receipt).count(), 0);
    await t.shot("receipt");
    await t.click("Close", receipt);
    await receipt.waitFor({ state: "hidden" });
    assert.equal(t.state.sent.length, 0);
    assert.equal(new URL(t.page.url()).searchParams.get("reservation"), null);
  },
  async "a record is corrected to not sharpened"(t) {
    t.finish(t.people.sam, 10);
    await t.label("sam");
    await t.click("Correct", t.task("Germaine’s receipt"));
    const fix = t.task("Correct Germaine");
    await fix.getByText(/20 cycles go back on the/).waitFor();
    await t.click("Not sharpened", fix);
    await fix.waitFor({ state: "hidden" });
    const [sent] = t.state.sent;
    assert.equal(sent.correct, true);
    assert.equal(sent.pairs, 0);
    assert.equal(sent.cyclesPerBlade, 0);
    assert(sent.expectedCompletedAt);
    // The receipt then takes no cycles for it.
    await t.go("/apps/sharpening", {
      event: t.session.id,
      reservation: t.people.sam.id,
    });
    const receipt = t.task("Germaine’s receipt");
    await receipt.getByText("Not sharpened").first().waitFor();
    assert.equal(await receipt.getByText("20 cycles").count(), 0);
  },
  async "a photo of a label opens its pair"(t) {
    await t.go("/apps/sharpening", { event: t.session.id });
    await t.page.getByLabel("Scan label image").setInputFiles({
      name: "skate-label.png",
      mimeType: "image/png",
      buffer: new Resvg(labelSvg(null, codes.sam, "compact"), {
        fitTo: { mode: "width", value: 480 },
      })
        .render()
        .asPng(),
    });
    await t.passes(t.task("Germaine")).waitFor();
  },
  async "the camera reads one label after another"(t) {
    await t.page.addInitScript(camera);
    await t.go("/apps/sharpening", { event: t.session.id });
    await t.page.locator('[data-job^="pair-"]').first().waitFor();
    // It is off until somebody asks for it.
    assert.equal(await t.page.evaluate(() => !!window.testCamera), false);
    // In the bar on a phone, among the bench's tools beside the wide one.
    await t.by(t.width === PHONE ? "link" : "button", "Scan").click();
    const video = t.page.locator(".grind-scan__cam[data-ready] video");
    await video.waitFor();
    // The picture fills the frame it is in.
    const [inner, outer] = await video.evaluate((node) =>
      [node, node.closest(".grind-scan__cam")].map((part) => {
        const { width, height } = part.getBoundingClientRect();
        return { width, height };
      }),
    );
    assert(Math.abs(inner.width - outer.width) < 3);
    assert(Math.abs(inner.height - outer.height) < 3);
    await t.shot("camera");
    // One label opens its pair; shut, the camera runs again and reads the next.
    const see = (code) =>
      t.page.evaluate((value) => {
        window.testQr = value;
      }, code);
    for (const who of ["sam", "priya"]) {
      await see(codes[who]);
      const pair = t.task(t.people[who].name);
      await t.passes(pair).waitFor();
      await see("");
      await t.click("Close", pair);
      await pair.waitFor({ state: "hidden" });
      await video.waitFor();
    }
    // Stop lets go of the camera and leads back to the bench.
    await t.click("Stop");
    await t.page.waitForFunction(
      () => window.testCamera.getTracks()[0].readyState === "ended",
    );
    await t.page.locator('[data-job^="pair-"][data-form="open"]').waitFor();
  },
  async "a player is found by name or team"(t) {
    await t.go("/apps/sharpening", { event: t.session.id });
    await t.page.locator('[data-job^="pair-"][data-form="open"]').waitFor();
    await t.page.keyboard.press("/");
    const find = t.task("Find player");
    const box = find.getByRole("searchbox");
    const rows = find.getByRole("listitem").getByRole("button");
    // Two of a name are told apart, and Enter does not choose between them.
    await box.fill("Germaine");
    await rows.nth(1).waitFor();
    assert.equal(await rows.count(), 2);
    assert.notEqual(
      await rows.nth(0).textContent(),
      await rows.nth(1).textContent(),
    );
    await t.shot("find");
    await box.press("Enter");
    assert.equal(await rows.count(), 2);
    // A team finds its players, and the keys alone open one.
    await box.fill("Ice Owls");
    await rows.filter({ hasText: "Shoresy" }).waitFor();
    await box.press("ArrowDown");
    await t.page.keyboard.press("Enter");
    await t.task("Shoresy").waitFor();
  },
  async "a wrong code is said and stays to be mended"(t) {
    await t.page.addInitScript(camera);
    await t.go("/apps/sharpening", { event: t.session.id, scan: "1" });
    await t.click("Code");
    const typed = t.task("Enter code");
    await typed.getByRole("textbox").fill("abc");
    await t.click("Look up", typed);
    await typed.getByText(/12-character/).waitFor();
    assert.equal(await typed.getByRole("textbox").inputValue(), "abc");
  },
  async "a walk-in’s hollows are asked before the first record"(t) {
    const pair = await t.label("alex", "Walk-in");
    const main = t.by("button", "Sharpened", pair);
    await main.waitFor();
    // What is on the blades is not known: nothing is recorded until it is.
    assert.equal(await main.isDisabled(), true);
    await t
      .by("group", "Current", pair)
      .getByRole("button", { name: "5/8″", exact: true })
      .click();
    let release;
    const read = new Promise((resolve) => {
      release = resolve;
    });
    await t.page.route("**/api/profile?*", async (route) => {
      if (new URL(route.request().url()).searchParams.has("id")) await read;
      await route.fallback();
    });
    await t.click("Save hollows", pair);
    await t.page.getByText(asSaid("Hollows saved.")).first().waitFor();
    // The passes are still the old ones: nothing is recorded until the profile is read.
    assert.equal(await main.isDisabled(), true);
    await t.shot("hollows-reading");
    release();
    assert.equal(t.state.sent[0].action, "profile-hollows");
    assert.equal(t.state.sent[0].currentHollow, FIVE);
    // The server's usual passes, now that the hollow stays as it is: they come with the profile read again.
    await t.page.waitForFunction(
      (field) => field.value === "6",
      await t.passes(pair).elementHandle(),
    );
    await main.click();
    await pair.waitFor({ state: "hidden" });
    const sent = t.state.sent[1];
    assert.equal(sent.action, "profile-sharpen");
    assert.equal(sent.confirmProfileHollows, true);
    assert.equal(sent.preferredHollow, FIVE);
    // Outside every session, and back at Walk-in.
    assert.equal(sent.eventId, undefined);
    await t.page.waitForURL(
      (url) =>
        url.pathname.endsWith("/walk-in") && !url.searchParams.has("event"),
    );
  },
  async "the session chosen for a label is remembered"(t) {
    t.state.hollows[t.people.alex.id].current = FIVE;
    let pair = await t.label("alex");
    await t.passes(pair).waitFor();
    // A reload does not ask again.
    await t.page.reload();
    pair = t.task("Shoresy");
    await t.passes(pair).waitFor();
    assert.equal(await t.by("form", "Open label").count(), 0);
    await t.click("Sharpened", pair);
    await pair.waitFor({ state: "hidden" });
    // Recorded for the session, though no reservation is claimed, and back at its bench.
    assert.equal(t.state.sent[0].eventId, t.session.id);
    assert.equal(t.state.sent[0].sessionId, undefined);
    await t.page.waitForURL(
      (url) => url.searchParams.get("event") === t.session.id,
    );
  },
  async "a walk-in's receipt offers no second record in its session"(t) {
    t.state.walkups = [
      {
        user_id: t.people.alex.id,
        name: "Shoresy",
        number: "77",
        hollow_id: FIVE,
        passes_per_blade: 9,
        cycles: 18,
        created_at: Date.now(),
      },
    ];
    t.state.history[t.people.alex.id] = [
      {
        id: "walk-in",
        session_id: t.session.id,
        description: "Saturday skate",
        created_at: Date.now(),
        hollow_id: FIVE,
        passes_per_blade: 9,
        pairs: 1,
        cycles: 18,
      },
    ];
    await t.label("alex");
    const receipt = t.task("Shoresy’s receipt");
    await receipt.getByText("18 cycles").first().waitFor();
    for (const name of ["Sharpened", "Sharpen again", "Correct"])
      assert.equal(await t.by("button", name, receipt).count(), 0);
  },
  async "a session counts done work only, whatever the list shows"(t) {
    t.finish(t.people.sam, 13, FIVE);
    t.finish(t.people.jordan, 9);
    await t.go("/apps/sharpening/history", { event: t.session.id });
    const rings = t.by("region", "Rings");
    const rows = t.page.locator(".grind-session-page__list > li");
    // Two done of four booked: 13 and 9 passes. A reservation takes nothing.
    const total = rings.getByText("2 pairs, 44 cycles", { exact: true });
    await total.waitFor();
    // In the order of the slots, with the hollow that was cut and the one booked.
    assert.deepEqual(await rows.locator("strong").allTextContents(), [
      "Germaine",
      "Nat",
      "Miigwan",
      "Germaine",
    ]);
    await rows
      .first()
      .getByText("13 passes, was 1/2")
      .filter({ visible: true })
      .first()
      .waitFor();
    await t.shot("session");
    // A number is matched whole: 0 is not 00.
    const box = t.page.getByRole("searchbox", { name: "Name or number" });
    for (const [term, number] of [
      ["#0", "Miigwan"],
      ["00", "Germaine"],
    ]) {
      await box.fill(term);
      await rows.nth(1).waitFor({ state: "detached" });
      assert.deepEqual(await rows.locator("strong").allTextContents(), [
        number,
      ]);
    }
    // A filter leaves the totals alone.
    await box.fill("");
    await t.page.getByRole("button", { name: /^Done/ }).click();
    await rows.nth(2).waitFor({ state: "detached" });
    assert.equal(await rows.count(), 2);
    await total.waitFor();
    // Turned to not sharpened, its cycles go back.
    t.finish(t.people.jordan, 0);
    await t.refresh();
    await rings.getByText("1 pair, 26 cycles", { exact: true }).waitFor();
    assert.equal(await rows.count(), 2);
  },
  async "what is set stays when the window changes size"(t) {
    const pair = await t.over("sam");
    await t.passes(pair).fill("13");
    const other = t.width < 1000 ? DESKTOP : PHONE;
    const size = (width) => t.page.setViewportSize({ width, height: HEIGHT });
    // Sheet or pane, there is one form and it keeps the draft.
    for (const width of [other, t.width]) {
      await size(width);
      await pair.getByText("26 cycles").first().waitFor();
      assert.equal(await t.passes(pair).count(), 1);
      assert.equal(await t.passes(pair).inputValue(), "13");
    }
    // Another hollow stays on the button too.
    await t.pick(pair, /^5\/8/);
    await t.passes(pair).fill("13");
    const main = t.by("button", "Sharpened at 5/8″", pair);
    await main.waitFor();
    await size(other);
    await main.waitFor();
    assert.equal(await main.count(), 1);
    await main.click();
    await pair.waitFor({ state: "hidden" });
    assert.equal(t.state.sent[0].cyclesPerBlade, 13);
  },
  async "a pair's history is held over a reload and closes by itself"(t) {
    earlier(t);
    const pair = await t.over("sam");
    const history = t.task("Germaine’s hollows");
    await t.click("History", pair);
    await history.waitFor();
    await t.page.keyboard.press("Escape");
    await history.waitFor({ state: "detached" });
    await pair.waitFor();
    await t.click("History", pair);
    await history.waitFor();
    await t.page.reload();
    await history.waitFor();
    await t.page.goBack();
    await history.waitFor({ state: "detached" });
    await t.passes(pair).waitFor();
    // Left closed, it stays closed.
    await t.page.reload();
    await t.passes(pair).waitFor();
    assert.equal(await history.count(), 0);
  },
  async "a pair opens in a browser that refuses to store anything"(t) {
    earlier(t);
    await t.page.addInitScript(() => {
      for (const name of ["getItem", "setItem", "removeItem"]) {
        const real = Storage.prototype[name];
        Storage.prototype[name] = function (...given) {
          if (this === sessionStorage)
            throw new DOMException("Refused.", "SecurityError");
          return real.apply(this, given);
        };
      }
    });
    await t.page.reload();
    const pair = await t.over("sam");
    await t.click("History", pair);
    const history = t.task("Germaine’s hollows");
    await history.waitFor();
    await t.page.keyboard.press("Escape");
    await history.waitFor({ state: "detached" });
    await t.passes(pair).waitFor();
  },
  async "a failed read holds the record and keeps what is set"(t) {
    const pair = await t.over("sam");
    await t.passes(pair).fill("13");
    t.state.unread = true;
    await t.refresh();
    await pair.getByText("Couldn’t load this pair").waitFor();
    assert.equal(await t.by("button", "Sharpened", pair).count(), 0);
    t.state.unread = false;
    await t.click("Try again", pair);
    await t.by("button", "Sharpened", pair).waitFor();
    assert.equal(await t.passes(pair).inputValue(), "13");
  },
  async "a ring replaced elsewhere is said first"(t) {
    const pair = await t.over("sam");
    await t.passes(pair).fill("13");
    t.state.generation = 6;
    t.state.remaining = 320;
    await t.refresh();
    await pair.getByText("Ring changed").waitFor();
    // No record until the sharpener has taken the new ring. The passes stay.
    assert.equal(await t.by("button", "Sharpened", pair).count(), 0);
    await t.click("Use current ring", pair);
    await pair.getByText("294 left after").waitFor();
    assert.equal(await t.passes(pair).inputValue(), "13");
    await t.click("Sharpened", pair);
    await pair.waitFor({ state: "hidden" });
    assert.equal(t.state.sent[0].ringGeneration, 6);
  },
  async "hollows changed elsewhere are said first"(t) {
    const pair = await t.over("sam");
    await t.passes(pair).fill("13");
    t.state.hollows[t.people.sam.id] = { preferred: FIVE, current: HALF };
    await t.refresh();
    await pair.getByText("Hollows changed").waitFor();
    assert.equal(await t.by("button", "Sharpened", pair).count(), 0);
    await t.click("Use latest", pair);
    await t.by("button", "Sharpened", pair).waitFor();
    assert.equal(await t.passes(pair).inputValue(), "13");
  },
  async "a reservation taken away leaves nothing to record"(t) {
    const pair = await t.over("sam");
    t.state.bookings = t.state.bookings.filter(
      ({ user_id }) => user_id !== t.people.sam.id,
    );
    await t.refresh();
    await pair.getByText("This reservation changed").waitFor();
    assert.equal(await t.by("button", "Sharpened", pair).count(), 0);
    await t.click("Back", pair);
    await pair.waitFor({ state: "hidden" });
    assert.equal(t.state.sent.length, 0);
  },
  async "a second press sends nothing more"(t) {
    const pair = await t.over("sam");
    await t.pick(pair, /^5\/8/);
    await t.passes(pair).fill("13");
    const release = t.hold();
    const reached = t.page.waitForRequest("**/api/profile-action**");
    await t.by("button", "Sharpened at 5/8″", pair).evaluate(async (button) => {
      button.click();
      button.click();
      // The key right after the press, before the write has said that it runs.
      for (let turn = 0; turn < 20; turn++) await null;
      document.activeElement.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await reached;
    // While it saves the pair cannot be left, by a key or a button, at any size.
    await t.page.keyboard.press("Escape");
    await t.page.setViewportSize({
      width: t.width < 1000 ? DESKTOP : PHONE,
      height: HEIGHT,
    });
    await pair.waitFor();
    await t.page.keyboard.press("Escape");
    const close = t.by("button", "Close", pair);
    assert.equal((await close.count()) && (await close.isEnabled()), false);
    await pair.waitFor();
    release();
    await pair.waitFor({ state: "hidden" });
    assert.equal(t.state.sent.length, 1);
  },
  async "a ring that runs short is said as on the bench"(t) {
    t.state.remaining = 20;
    // Whoever may replace the ring is known from here.
    await t.page.route("**/api/dashboard?*", (route) =>
      route.fulfill({ json: fixture }),
    );
    await t.page.reload();
    const pair = await t.over("sam");
    await t.passes(pair).fill("13");
    await pair.getByText("20 cycles left, 26 needed").waitFor();
    await t.by("button", "Replace ring", pair).waitFor();
    await t.passes(pair).fill("10");
    await pair.getByText("0 left after").waitFor();
    assert.equal(await t.by("button", "Replace ring", pair).count(), 0);
  },
  async "a second press on the bench sends nothing more"(t) {
    await t.go("/apps/sharpening", { event: t.session.id });
    const bench = t.page.locator('[data-job^="pair-"][data-form="open"]');
    const release = t.hold();
    const main = t.by("button", "Sharpened", bench);
    await main.waitFor();
    const reached = t.page.waitForRequest("**/api/profile-action**");
    await main.evaluate((button) => {
      button.click();
      button.click();
    });
    await reached;
    release();
    await t.page
      .getByText(/, sharpened$/)
      .first()
      .waitFor();
    assert.equal(t.state.sent.length, 1);
  },
  async "without the role the pair says so"(t) {
    t.state.operator = false;
    await t.label("sam");
    const pair = t.task("Pair");
    await pair.getByText("Sharpening access required").waitFor();
    // Neither the pair nor the bench under it can be worked from there.
    assert.equal(await t.passes(pair).count(), 0);
    assert.equal(await t.by("button", "Sharpened", pair).count(), 0);
    await t.shot("refused");
  },
};

const browser = await chromium.launch({ headless: true });
const failed = [];
let ran = 0;
try {
  // One width, or checks by a part of their name, or both.
  const asked = process.argv.slice(2);
  const at = asked.find((word) => /^\d+$/.test(word));
  const only = asked.filter((word) => word !== at).join(" ");
  for (const width of at ? [Number(at)] : [PHONE, 820, DESKTOP])
    for (const [name, check] of Object.entries(checks)) {
      if (only && !name.includes(only)) continue;
      ran++;
      const t = await rink(browser, width);
      try {
        await check(t);
        assert.deepEqual(t.failures, []);
        console.log(`ok ${width} ${name}`);
      } catch (error) {
        failed.push(name);
        await t.shot(`red-${failed.length}`);
        console.log(`FAIL ${width} ${name}: ${error.message.slice(0, 700)}`);
      }
      await t.page.close();
    }
} finally {
  await browser.close();
}
assert(ran, "no check has that name");
assert.equal(failed.length, 0, "pair checks failed");
