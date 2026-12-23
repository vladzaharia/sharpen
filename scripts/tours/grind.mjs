import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { appSwitch } from "../account-controls.mjs";
import { fixtureMedia } from "../browser-media.mjs";
import { PINNED_NOW as now, setTextScale } from "../player-checks/fixture.mjs";
import { staffProfile } from "../staff-fixture.mjs";
import {
  button,
  checkCue,
  chooseTour,
  coach,
  mockTours,
  offer,
  target,
} from "./harness.mjs";

const { hollows } = JSON.parse(
  await readFile(
    new URL("../../test/fixtures/dashboard.json", import.meta.url),
    "utf8",
  ),
);
const guild = "100000000000000002";
const operator = "100000000000000010";
const timeZone = "America/Los_Angeles";
const half = "radius-1_2";
const session = {
  id: "100000000000000020",
  description: "Saturday skate",
  startsAt: now + 300,
  endsAt: now + 3900,
};

function person(id, name, number) {
  return {
    discord_id: `1000000000000000${id}`,
    discord_name: name,
    person: { id: `p${id}`, name, number, team_id: "t1" },
    avatar: null,
    registered_at: now * 1000,
    preferred_hollow: half,
    current_hollow: half,
    team_name: "Blue Team",
    codes: [],
    history: [],
    reservations: [],
    used_hollows: [],
  };
}

async function mockGrind(page, origin) {
  const next = person("31", "Sam Chen", "0");
  const change = person("32", "Morgan Li", "12");
  const reviewed = person("33", "Kim Lee", "00");
  const walk = person("34", "Casey Park", "19");
  const guest = person("35", "Alex Roy", "21");
  for (const [slot, player] of [next, change, reviewed].entries()) {
    const done = player === reviewed;
    player.reservations.push({
      session_id: session.id,
      description: session.description,
      starts_at: session.startsAt + slot * 300,
      session_starts_at: session.startsAt,
      user_id: player.discord_id,
      slot,
      cancelled: 0,
      hollow_id: player === change ? "radius-5_8" : half,
      hollow_change: player === change ? 1 : 0,
      completed_at: done ? (now - 1) * 1000 : null,
      outcome: done ? "sharpened" : null,
      actual_hollow_id: done ? half : null,
      actual_cycles_per_blade: done ? 6 : null,
      actual_pairs: done ? 1 : null,
    });
  }
  const walkup = {
    user_id: walk.discord_id,
    name: walk.person.name,
    number: walk.person.number,
    avatar: null,
    hollow_id: half,
    created_at: (now - 10) * 1000,
    cycles: 8,
    passes_per_blade: 4,
  };
  walk.history.push({
    ...walkup,
    session_id: session.id,
    description: session.description,
  });
  const grants = {
    administrator: false,
    manager: false,
    operator: true,
    scheduler: false,
  };
  const state = {
    next,
    change,
    reviewed,
    walk,
    guest,
    grants,
    modules: ["sharpening"],
    events: [session],
    players: [next, change, reviewed, walk, guest],
    walkups: [walkup],
    writes: [],
    labels: [],
    profiles: [],
    reads: [],
    cancelled: false,
    profileDenied: false,
  };
  await page.route(`${origin}/api/**`, (route) => {
    const request = route.request();
    const { pathname, searchParams: q } = new URL(request.url());
    const reply = (json) => route.fulfill({ json });
    if (request.method() !== "GET") {
      state.writes.push(pathname);
      return route.abort();
    }
    state.reads.push(pathname);
    const name = "Ice Owls";
    const common = {
      guildId: guild,
      ...grants,
      csrf: "fixture-csrf",
      enabledModules: state.modules,
      now,
      timeZone,
      teams: [],
      hollows,
      equipment: {
        epoch: 1,
        cyclesPerBlade: 4,
        rings: [
          { id: half, remaining: 210, generation: 1 },
          { id: "radius-5_8", remaining: 28, generation: 2 },
        ],
      },
    };
    switch (pathname) {
      case "/api/servers":
        return reply({ servers: [{ name, id: guild, ...grants }] });
      case "/api/apps":
        return reply({
          apps: (grants.operator ? ["sharpening", "player"] : ["player"]).map(
            (id) => ({
              id,
              servers: [{ guildId: guild, name, icon: null, context: "" }],
            }),
          ),
        });
      case "/api/profile": {
        const id = q.get("id");
        if (!id) return staffProfile(route, state.modules, grants);
        state.profiles.push(id);
        if (state.profileDenied)
          return route.fulfill({
            status: 403,
            json: { error: "Sharpening access required." },
          });
        const profile = state.players.find((p) => p.discord_id === id);
        assert.ok(profile);
        return reply({ ...common, profile });
      }
      case "/api/profiles": {
        const input = q.get("q").toLowerCase();
        const profiles = state.players.filter(
          (p) =>
            p.person.name.toLowerCase().includes(input) ||
            p.person.number === input,
        );
        return reply({ ...common, profiles, total: profiles.length });
      }
      case "/api/sharpening-events":
        return reply({
          operatorId: operator,
          events: state.events,
          now,
          timeZone,
        });
      case "/api/event-roster": {
        assert.equal(q.get("event"), session.id);
        const reservations = state.players.flatMap((p) =>
          p.reservations.map((r) => ({
            ...r,
            name: p.person.name,
            number: p.person.number,
            avatar: null,
          })),
        );
        return reply({
          ...session,
          now,
          timeZone,
          status: state.cancelled ? "cancelled" : "scheduled",
          capacity: 12,
          workOpen: !state.cancelled,
          slotMinutes: 5,
          offers: { sent: 0, reserved: 0, open: 0 },
          reservations,
          walkups: state.walkups,
          walkIns: [],
        });
      }
      case "/api/labels":
        return reply({ ...common, labels: [], total: 0, batches: [] });
      case "/api/label":
      case "/api/label-details":
        state.labels.push(pathname);
        return route.fulfill({
          status: 404,
          json: { error: "Unknown label." },
        });
      default:
        return route.fulfill({ status: 404, json: { error: "Unavailable." } });
    }
  });
  return state;
}

export async function grind({
  browser,
  origin,
  output,
  width,
  height,
  scale = 100,
}) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
  });
  await context.clock.install({ time: now * 1000 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  await fixtureMedia(page);
  const server = await mockGrind(page, origin);
  const tours = await mockTours(page, origin, [
    "grindPair",
    "grindHollow",
    "grindFinish",
    "grindReceipt",
  ]);
  await page.addInitScript(() => {
    window.cameraRequests = 0;
    // WebKit can recreate its native MediaDevices wrapper after GC.
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getUserMedia() {
          window.cameraRequests++;
          return Promise.reject(new DOMException("Denied", "NotAllowedError"));
        },
      },
    });
  });
  const show = async (path = "", params = {}) => {
    await page.goto(
      origin +
        "/apps/sharpening" +
        path +
        "?" +
        new URLSearchParams({ guild, ...params }),
    );
    await setTextScale(page, scale);
  };
  const shot = (name) =>
    page.screenshot({
      path: `${output}/grind-${width}-${scale}-${name}.png`,
    });
  const cue = coach(page);
  const step = async (name, position, action = "Next") => {
    if (action) await button(cue, action).click();
    await checkCue(page, `grind-${name}`, position);
    if (height < 430)
      await page.waitForFunction(() => {
        const card = document.querySelector(".coach");
        if (card?.closest(".work-sheet")) return true;
        const nav = document.querySelector(".app-nav");
        return (
          !nav ||
          getComputedStyle(nav).position !== "fixed" ||
          card?.getBoundingClientRect().bottom <=
            nav.getBoundingClientRect().top
        );
      });
    await shot(name);
  };
  const done = async () => {
    const inside = await page.locator(".work-sheet .coach").count();
    await button(cue, "Done").click();
    await cue.waitFor({ state: "detached" });
    if (inside) {
      await page.waitForFunction(
        () =>
          document.activeElement?.closest(".work-sheet") &&
          !document.activeElement.closest(".coach"),
      );
    }
  };
  const work = page.locator(".work-sheet, .work-pane");
  const chooseWork = async (name) => {
    await button(work, "Tours").click();
    const picker = page.getByRole("dialog", { name: "Tours", exact: true });
    await picker.waitFor();
    await shot("work-menu");
    await button(picker, name).click();
  };
  const closeWork = async () => {
    await button(work, "Close").click();
    await work.waitFor({ state: "detached" });
  };
  const find = async (name) => {
    await page.getByRole("searchbox", { name: "Find player" }).fill(name);
    await page.getByRole("button", { name: new RegExp(name) }).click();
    await work.waitFor();
  };

  const cameraCount = () => page.evaluate(() => window.cameraRequests);
  const noHelp = async () => {
    assert.equal(await page.locator(".coach").count(), 0);
    assert.equal(await button(work, "Tours").count(), 0);
  };
  const menu = page.getByRole("dialog", { name: "Tours", exact: true });
  const booking = target(page, "grind-open-pair");
  const latest = target(page, "grind-open-receipt");
  const event = { event: session.id };
  const search = page.getByRole("searchbox", { name: "Name or jersey" });
  const review = async () => {
    await chooseTour(page, "Review a receipt");
    await step("reviewed-filter", "1 of 4", null);
    await step("open-receipt", "2 of 4");
    await latest.click();
    await step("identity", "3 of 4", null);
    assert.equal(await button(work, "Correct outcome").count(), 0);
  };

  async function inline() {
    // A live work form stays mounted behind Scan. Returning to it keeps
    // the draft and re-enables only this skater's contextual tasks.
    await show("", event);
    await booking.click();
    const editor = page.locator(".work-pane");
    await editor.waitFor();
    const passes = editor.locator("input[name=cyclesPerBlade]");
    await passes.fill("5");
    await chooseWork("Finish a pair");
    await step("identity", "1 of 3", null);
    assert.ok(
      await page.evaluate(() => Object.hasOwn(navigator, "mediaDevices")),
    );
    await button(page, "Scan label").click();
    const blocked = page.getByRole("dialog", { name: "Camera blocked" });
    await blocked.waitFor();
    await noHelp();
    await page.keyboard.press("Escape");
    await blocked.waitFor({ state: "detached" });
    await button(editor, "Tours").waitFor();
    assert.equal(await passes.inputValue(), "5");
    assert.equal(await cue.count(), 0);
    await closeWork();

    // Opening a label dialog or reading the inventory does not look up a code,
    // print or create a batch. The chooser can lead back to the actual Bench.
    await show("/labels");
    await button(page, "New batch").click();
    const modal = page.getByRole("dialog", { name: "New batch" });
    await modal.waitFor();
    await noHelp();
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "detached" });
    await chooseTour(page, "Find a pair");
    await step("scan", "1 of 3", null);
    assert.equal(new URL(page.url()).pathname, "/apps/sharpening");
    await page.keyboard.press("Escape");
    await cue.waitFor({ state: "detached" });

    // A refused player read cannot leave generic roster tasks over the failure.
    server.profileDenied = true;
    await show("", { ...event, reservation: server.next.discord_id });
    await button(editor, "Try again").waitFor();
    await appSwitch(page).click();
    await page.getByRole("link", { name: /Stride/ }).waitFor();
    assert.equal(await button(page, "Tours").count(), 0);
    await noHelp();
  }

  async function edges() {
    // A selected player is never lost to the chooser, a cue or a keyboard dismissal.
    await show("", event);
    await booking.waitFor();
    await chooseTour(page, "Finish a pair");
    await step("open-pair", "1 of 4", null);
    await booking.click();
    await step("identity", "2 of 4", null);
    await page.keyboard.press("Escape");
    await cue.waitFor({ state: "detached" });
    const passes = work.locator("input[name=cyclesPerBlade]");
    await passes.fill("5");
    for (const dismiss of [
      () => page.keyboard.press("Escape"),
      () => page.goBack(),
    ]) {
      await button(work, "Tours").click();
      await menu.waitFor();
      await dismiss();
      await menu.waitFor({ state: "detached" });
      await button(work, "Tours").waitFor();
      assert.equal(await passes.inputValue(), "5");
    }
    await closeWork();

    // Respect the search and actual first pending slot, even for 0 and 00.
    await search.fill("#00");
    await latest.waitFor();
    assert.equal(
      await latest.getAttribute("data-player"),
      server.reviewed.discord_id,
    );
    assert.equal(await booking.count(), 0);
    const filtered = await chooseTour(page);
    for (const name of ["Check the hollow", "Finish a pair"])
      assert.equal(await button(filtered, name).count(), 0);
    await button(filtered, "Review a receipt").click();
    await step("reviewed-filter", "1 of 5", null);
    assert.equal(await search.inputValue(), "#00");
    await page.keyboard.press("Escape");
    await cue.waitFor({ state: "detached" });
    await search.fill("");
    await booking.waitFor();

    // A roster poll retires the guide instead of pointing to another skater.
    const before = server.profiles.length;
    await chooseTour(page, "Check the hollow");
    await step("open-pair", "1 of 4", null);
    assert.equal(
      await booking.getAttribute("data-player"),
      server.next.discord_id,
    );
    const old = { ...server.next.reservations[0] };
    Object.assign(server.next.reservations[0], {
      outcome: "not-sharpened",
      completed_at: now * 1000,
    });
    await page.clock.fastForward(5500);
    await page
      .locator(
        `[data-tour=grind-open-pair][data-player="${server.change.discord_id}"]`,
      )
      .waitFor();
    await cue.waitFor({ state: "detached" });
    assert.equal(server.profiles.length, before);
    await chooseTour(page, "Check the hollow");
    await step("open-pair", "1 of 5", null);
    await booking.click();
    await step("requested", "2 of 5", null);
    await step("actual", "3 of 5");
    await step("passes", "4 of 5");
    await step("change", "5 of 5");
    await done();
    await shot("change-focus");
    assert.equal(await passes.inputValue(), "10");
    // Only the operator can open the confirmation. It cannot launch a tour.
    await button(work, "Complete reservation").click();
    const confirm = page.getByRole("dialog", { name: "Hollow changed" });
    await confirm.waitFor();
    await noHelp();
    await page.keyboard.press("Escape");
    await confirm.waitFor({ state: "detached" });
    await closeWork();

    await latest.click();
    await chooseWork("Review a receipt");
    await step("identity", "1 of 3", null);
    await step("receipt", "2 of 3");
    await target(page, "grind-receipt").getByText("0 cycles").waitFor();
    await step("correct", "3 of 3");
    await done();
    await button(work, "Correct outcome").click();
    await button(work, "Back").waitFor();
    await noHelp();
    await button(work, "Back").click();
    await closeWork();
    Object.assign(server.next.reservations[0], old);

    // Cancelled history still has recorded facts. A Walk-in has no correction.
    server.cancelled = true;
    await show("/history", event);
    await latest.waitFor();
    await review();
    await step("receipt", "4 of 4");
    await done();
    await closeWork();
    await search.fill("Casey");
    await latest.waitFor();
    await review();
    await step("walk-receipt", "4 of 4");
    await done();
    await shot("walk-focus");
    await page.keyboard.press("Escape");
    await work.waitFor({ state: "detached" });
    await page.waitForFunction(() => document.activeElement?.dataset.player);
    assert.equal(
      await latest.evaluate((n) => document.activeElement === n),
      true,
    );
    await show("", event);
    await page.getByText("This session is no longer available.").waitFor();
    await noHelp();
    assert.equal(await target(page, "grind-scan").count(), 0);
    server.cancelled = false;

    // A saved manual job belongs only to today. A first visit still opens
    // a receipt, and the tour must never choose Sharpen again.
    server.guest.history.push({
      ...server.walk.history[0],
      session_id: "manual:test",
      user_id: server.guest.discord_id,
    });
    await show("/walk-in");
    await find("Alex");
    await chooseWork("Review a receipt");
    await step("identity", "1 of 2", null);
    await step("walk-receipt", "2 of 2");
    await done();
    await button(work, "Sharpen again").waitFor();
    await closeWork();
    server.guest.history.length = 0;

    // No session, a future session, and a session without a roster are all
    // valid entries. Only an explicit choice carries the selected session.
    for (const later of [false, true]) {
      server.events = later
        ? [
            {
              ...session,
              startsAt: session.startsAt + 86400,
              endsAt: session.endsAt + 86400,
            },
          ]
        : [];
      await show();
      await page
        .getByRole("heading", {
          name: later ? session.description : "Sessions",
          exact: true,
        })
        .first()
        .waitFor();
      await chooseTour(page, "Find a pair");
      if (later) await step("upcoming", "1 of 5", null);
      await step("walk", later ? "2 of 5" : "1 of 4", later ? "Next" : null);
      await button(cue, "Focus").click();
      await page.keyboard.press("Enter");
      await step("target", later ? "3 of 5" : "2 of 4", null);
      assert.equal(new URL(page.url()).searchParams.has("event"), false);
      await page.keyboard.press("Escape");
      await cue.waitFor({ state: "detached" });
    }
    server.events = [session];
    server.players = [server.guest];
    server.walkups = [];
    await show("", event);
    await target(page, "grind-empty-walk").waitFor();
    const empty = await chooseTour(page);
    assert.equal(await empty.locator("li").count(), 1);
    await button(empty, "Find a pair").click();
    await step("scan", "1 of 5", null);
    await step("empty-walk", "2 of 5");
    await target(page, "grind-empty-walk").click();
    await step("target", "3 of 5", null);
    assert.equal(new URL(page.url()).searchParams.get("event"), session.id);
    await step("label-options", "4 of 5");
    await step("find", "5 of 5");
    await done();
    await find("Alex");
    await work.getByText(/Walk-in · Saturday skate/).waitFor();
    await closeWork();

    // No prompt on tour selection. Entering Scan deliberately retires the
    // cue. Back from denied camera returns to the same Bench with no retry.
    await show("", event);
    await target(page, "grind-empty-walk").waitFor();
    await chooseTour(page, "Find a pair");
    await step("scan", "1 of 5", null);
    assert.equal(await cameraCount(), 0);
    assert.ok(
      await page.evaluate(() => Object.hasOwn(navigator, "mediaDevices")),
    );
    await button(page, "Scan label").click();
    const blocked = page.getByRole("dialog", { name: "Camera blocked" });
    await blocked.waitFor();
    await noHelp();
    assert.equal(await cameraCount(), 1);
    await page.keyboard.press("Escape");
    await blocked.waitFor({ state: "detached" });
    await target(page, "grind-empty-walk").waitFor();
    await noHelp();
    assert.equal(await cameraCount(), 1);

    // Revocation in a fresh response hides all tasks.
    tours.refuse = true;
    const read = page.waitForResponse(
      (r) => r.url().includes("/api/tours") && r.request().method() === "GET",
    );
    await show("", event);
    await target(page, "grind-empty-walk").waitFor();
    assert.equal((await read).status(), 403);
    await noHelp();
  }

  try {
    await show("", { event: session.id });
    await offer(page).waitFor();
    assert.equal(await offer(page).locator("h2").textContent(), "Find a pair");
    assert.deepEqual(tours.writes, []);
    // The unsolicited tour offer is non-modal. A sharpener returning
    // after reload can go straight to a name or jersey with the keyboard.
    await page.keyboard.press("/");
    const lookup = page
      .getByRole("dialog", { name: "Find player" })
      .getByRole("searchbox");
    await lookup.waitFor();
    await offer(page).waitFor({ state: "detached" });
    await lookup.fill("Alex");
    await lookup.press("/");
    assert.equal(await lookup.inputValue(), "Alex/");
    await page.keyboard.press("Escape");
    await lookup.waitFor({ state: "detached" });
    assert.deepEqual(tours.writes, []);
    assert.equal(await cameraCount(), 0);
    await page.reload();
    await offer(page).waitFor();
    await shot("invite");
    await button(offer(page), "Start tour").click();
    await step("scan", "1 of 3", null);
    await step("roster-search", "2 of 3");
    await step("open-pair", "3 of 3");
    await done();
    assert.equal(await page.evaluate(() => window.cameraRequests), 0);
    assert.deepEqual(server.profiles, []);

    const picker = await chooseTour(page);
    for (const name of [
      "Find a pair",
      "Check the hollow",
      "Finish a pair",
      "Review a receipt",
    ])
      await button(picker, name).waitFor();
    await shot("picker");
    await button(picker, "Check the hollow").click();
    await step("open-pair", "1 of 4", null);
    await button(cue, "Focus").click();
    assert.equal(
      await target(page, "grind-open-pair").evaluate(
        (node) => document.activeElement === node,
      ),
      true,
    );
    await page.keyboard.press("Enter");
    await step("requested", "2 of 4", null);
    assert.equal(
      new URL(page.url()).searchParams.get("reservation"),
      server.next.discord_id,
    );
    await step("actual", "3 of 4");
    if (width === 390) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.locator(".work-pane .work-form").waitFor();
      await step("actual", "3 of 4", null);
      assert.equal(await page.locator(".work-sheet").count(), 0);
      await shot("resize-desktop");
      await page.setViewportSize({ width, height });
      await page.locator(".work-sheet .coach").waitFor();
      await step("actual", "3 of 4", null);
      assert.equal(await page.locator(".work-pane").count(), 0);
    }
    await step("passes", "4 of 4");
    await step("actual", "3 of 4", "Back");
    await step("passes", "4 of 4");
    await done();
    await chooseWork("Finish a pair");
    await step("identity", "1 of 3", null);
    await step("outcome", "2 of 3");
    await step("complete", "3 of 3");
    await done();
    await closeWork();

    await chooseTour(page, "Review a receipt");
    await step("reviewed-filter", "1 of 5", null);
    await step("open-receipt", "2 of 5");
    await target(page, "grind-open-receipt").click();
    await step("identity", "3 of 5", null);
    await step("receipt", "4 of 5");
    await step("correct", "5 of 5");
    await done();
    await closeWork();

    // Change destinations through the live Bench instead of unloading the
    // document during a roster poll. Keep the event until explicitly cleared.
    await page
      .getByRole("navigation", { name: "Places" })
      .getByRole("link", { name: "Walk-in", exact: true })
      .click();
    const attached = page.getByRole("combobox", {
      name: "Session",
      exact: true,
    });
    await attached.getByText(/Saturday skate/).waitFor();
    await attached.click();
    await page.getByRole("option", { name: "No session", exact: true }).click();
    await target(page, "grind-target").getByText("No session").waitFor();
    assert.equal(new URL(page.url()).searchParams.has("event"), false);
    await chooseTour(page, "Find a pair");
    await step("target", "1 of 3", null);
    await step("label-options", "2 of 3");
    await step("find", "3 of 3");
    await done();
    await find("Alex");
    await work.getByText(/Walk-in · No session/).waitFor();
    await chooseWork("Check the hollow");
    await step("preferred", "1 of 3", null);
    await step("actual", "2 of 3");
    const rows = await work
      .locator(".scan-ring strong")
      .evaluate((label) =>
        Math.round(
          label.getBoundingClientRect().height /
            Number.parseFloat(getComputedStyle(label).lineHeight),
        ),
      );
    assert.equal(rows, 1, "Keep the hollow and inch mark together");
    if (scale === 200) {
      await page.waitForFunction(() => {
        const copy = document.querySelector(".coach-copy");
        return copy && copy.scrollHeight <= copy.clientHeight + 1;
      });
      await work.getByText("Radius ring").waitFor();
    }
    await step("passes", "3 of 3");
    await done();
    await chooseWork("Finish a pair");
    await step("identity", "1 of 2", null);
    await step("complete", "2 of 2");
    assert.equal(await button(work, "Not sharpened").count(), 0);
    await done();
    await closeWork();

    if (width === 1440) await inline();
    if (width === 390) await edges();
    assert.deepEqual(server.labels, []);
    assert.deepEqual(server.writes, []);
    assert.equal(await page.evaluate(() => window.cameraRequests), 0);
    assert.ok(tours.reads.every((r) => r.surface === "sharpening"));
    assert.deepEqual(errors, []);
  } catch (e) {
    await shot("error");
    console.error({
      url: page.url(),
      errors,
      reads: server.reads.slice(-6),
      writes: tours.writes.slice(-1),
      text: (await page.locator("body").textContent()).slice(-440),
    });
    throw e;
  } finally {
    await context.close();
  }
}
