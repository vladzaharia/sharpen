import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { publicUrl } from "../src/hosts.ts";
import { openAccount, openClubs } from "./account-controls.mjs";
import { chromium } from "./browsers.mjs";
import { checkGrindTools } from "./grind-tools-check.mjs";
import { asSaid } from "./said.mjs";
import { staffProfile } from "./staff-fixture.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const guild = "100000000000000002";
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  const sharpener = {
    administrator: false,
    operator: true,
    manager: false,
    scheduler: false,
  };
  await page.route(`**/api/profile?*`, (route) =>
    staffProfile(route, ["sharpening"], sharpener),
  );
  const other = "100000000000000003";
  const servers = [
    { id: guild, name: "North Shore", ...sharpener },
    { id: other, name: "Blue Ice", ...sharpener },
  ];
  await page.route(`**/api/servers`, (route) =>
    route.fulfill({ json: { servers } }),
  );
  await page.route(`**/api/apps`, (route) =>
    route.fulfill({
      json: {
        apps: ["player", "sharpening"].map((id) => ({
          id,
          servers: servers.map(({ id: guildId, name }) => ({
            guildId,
            name,
            identity:
              id === "player"
                ? { name: "Jamie", number: guildId === guild ? "00" : "0" }
                : undefined,
          })),
        })),
      },
    }),
  );
  await page.route(`**/api/sharpening-events**`, (route) =>
    route.fulfill({ status: 401, json: { error: "Sign in with Discord." } }),
  );
  await page.goto(`${origin}/apps/sharpening?guild=${guild}`);
  const alert = page.getByRole("alert");
  await alert.getByText(asSaid("Sign in with Discord.")).waitFor();
  assert.equal(
    await alert.getByRole("button", { name: "Try again" }).count(),
    0,
  );
  const signIn = page.getByRole("link", { name: "Sign in", exact: true });
  assert.match(
    (await signIn.getAttribute("href")) ?? "",
    /^(\/signin|\/auth\/discord|https?:\/\/[^/]+\/)/,
  );
  assert.match(
    decodeURIComponent((await signIn.getAttribute("href")) ?? ""),
    /apps\/sharpening/,
  );
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );

  // A camera prompt can stay open indefinitely. Cancel must release even a late grant.
  await page.addInitScript(() => {
    window.blockCamera = false;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: () => {
          if (window.blockCamera)
            return Promise.reject(
              new DOMException("Denied", "NotAllowedError"),
            );
          return new Promise((resolve) => {
            window.grantCamera = () =>
              resolve({
                getTracks: () => [
                  {
                    stop() {
                      window.released = true;
                    },
                  },
                ],
              });
          });
        },
      },
    });
  });
  const now = Math.floor(Date.now() / 1000);
  const current = {
    id: "100000000000000020",
    description: "Saturday skate",
    startsAt: now,
    endsAt: now + 3600,
  };
  const next = {
    id: "100000000000000021",
    description: "Evening skate",
    startsAt: now + 7200,
    endsAt: now + 10800,
  };
  let zone = "America/Los_Angeles";
  let gone = false;
  const opened = [];
  await page.route(`**/api/sharpening-events**`, (route) => {
    const selected = new URL(route.request().url()).searchParams.get("guild");
    return route.fulfill({
      json: {
        operatorId: "100000000000000010",
        timeZone: zone,
        events: selected === guild ? [next, current] : [],
      },
    });
  });
  await page.route(`**/api/event-roster**`, (route) => {
    const query = new URL(route.request().url()).searchParams;
    const session = query.get("event") === current.id ? current : next;
    opened.push([query.get("guild"), query.get("event")]);
    if (gone && session === current)
      return route.fulfill({
        status: 400,
        json: { error: "Event not found." },
      });
    return route.fulfill({
      json: {
        ...session,
        timeZone: zone,
        slotMinutes: 5,
        capacity: 6,
        workOpen: true,
        status: "scheduled",
        offers: { sent: 0, reserved: 0, open: 0 },
        reservations: [],
        walkups: [],
        walkIns: [],
        order: [],
      },
    });
  });
  const by = (role, name, scope = page) =>
    scope.getByRole(role, { name, exact: true });
  const click = (name, scope) => by("button", name, scope).click();
  // Under 768 px the scanner opens from the middle of the bar.
  const scanFromBar = () =>
    by("link", "Scan", by("navigation", "Places")).click();
  // Sessions beside the bench are strips; one opens before it can be chosen.
  const openSession = async (event) => {
    await page
      .getByRole("button", { name: new RegExp(event.description) })
      .last()
      .click();
    await click("Go to bench");
  };
  const heading = (event) => by("heading", event.description).waitFor();
  await page.goto(`${origin}/apps/sharpening?guild=${guild}`);
  await heading(current);
  await by("button", "My account, Jamie 00").waitFor();
  const controls = await openAccount(page);
  // Hollows and Labels are places of the menu, not of the account.
  for (const name of [/^Hollows/, /^Labels$/])
    assert.equal(await controls.getByRole("link", { name }).count(), 0);
  assert.equal(
    await controls.getByRole("link", { name: "Settings", exact: true }).count(),
    0,
  );
  await page.keyboard.press("Escape");
  await controls.waitFor({ state: "hidden" });
  assert.equal(await page.getByRole("dialog").count(), 0);
  // Every place of Grind stands behind Everything on a phone, and Back shuts it.
  const places = by("navigation", "Places");
  const everything = by("navigation", "Everything");
  await click("Everything", places);
  await by("link", "Hollows", everything).waitFor();
  await by("link", "Labels", everything).waitFor();
  // The foot of the menu.
  for (const [name, path] of [
    ["Session posts", "/settings/sharpening?part=posts"],
    ["Account", "/apps?from=app&side=account"],
    ["Help", "/docs/sharpeners"],
  ]) {
    const href = await by("link", name, everything).getAttribute("href");
    const to = new URL(href, page.url());
    to.searchParams.delete("guild");
    assert.equal(to.pathname + to.search, path, name);
  }
  await page.goBack();
  await everything.waitFor({ state: "hidden" });
  await heading(current);
  assert.equal(
    await page.evaluate(() =>
      localStorage.getItem("sharpen.icon-release.sharpening"),
    ),
    null,
    "Grind never tracks native icon releases",
  );
  await scanFromBar();
  await page.waitForFunction(() => !!window.grantCamera);
  await click("Stop");
  await heading(current);
  await page.evaluate(() => window.grantCamera());
  await page.waitForFunction(() => window.released);
  // The shut block is drawn leaving, so its picture goes a moment later.
  await page.locator("video").waitFor({ state: "detached" });
  assert.equal(new URL(page.url()).searchParams.has("scan"), false);
  // Back closes what the bar opened.
  await scanFromBar();
  await by("button", "Stop").waitFor();
  await page.goBack();
  await by("button", "Stop").waitFor({ state: "hidden" });
  await heading(current);
  await page.evaluate(() => {
    window.blockCamera = true;
  });
  await scanFromBar();
  const blocked = by("region", "Scan label");
  await blocked.getByText("Camera blocked", { exact: true }).waitFor();
  await by("button", "Try again", blocked).waitFor();
  await click("Find", blocked);
  const manual = by("dialog", "Find player");
  await by("searchbox", "Name, number or team", manual).waitFor();
  await page.keyboard.press("Escape");
  await manual.waitFor({ state: "hidden" });
  // Escape leaves a blocked camera too.
  await page.keyboard.press("Escape");
  await by("button", "Stop").waitFor({ state: "hidden" });
  await heading(current);
  await page.keyboard.press("/");
  await manual.waitFor();
  await page.keyboard.press("Escape");
  await heading(current);

  // Losing the event while the prompt is open must close the scanner,
  // preserve the reason, and never silently start another session.
  await page.evaluate(() => {
    window.blockCamera = false;
    window.grantCamera = undefined;
    window.released = false;
  });
  await scanFromBar();
  await page.waitForFunction(() => !!window.grantCamera);
  gone = true;
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await page.getByText("Removed", { exact: true }).waitFor();
  assert.equal(await page.locator("video").count(), 0);
  await page.evaluate(() => window.grantCamera());
  await page.waitForFunction(() => window.released);
  assert.equal(await by("button", "Scan").count(), 0);
  await openSession(next);
  await heading(next);
  assert.equal(new URL(page.url()).searchParams.get("event"), next.id);
  await openClubs(page, "North Shore");
  await by("region", "Switch server")
    .getByRole("button", { name: /Blue Ice/ })
    .click();
  await by("button", "My account, Jamie 0").waitFor();
  await page.getByText("No sessions", { exact: true }).waitFor();
  const switched = new URL(page.url()).searchParams;
  assert.equal(switched.get("guild"), other);
  assert.equal(switched.has("event"), false);
  assert.ok(
    opened.every(
      ([id, event]) => id === guild && [current.id, next.id].includes(event),
    ),
  );
  await page.goBack();
  await heading(next);
  await by("button", "My account, Jamie 00").waitFor();
  // A shift board stays open overnight in the rink's time zone. At midnight,
  // pick the first eligible shift, but preserve an explicit choice and search.
  gone = false;
  zone = "America/New_York";
  const before = new Date("2030-02-03T23:59:00-05:00");
  const overnight = (epoch) => {
    current.startsAt = epoch + 120;
    current.endsAt = current.startsAt + 3600;
    next.startsAt = epoch + 7200;
    next.endsAt = next.startsAt + 3600;
  };
  overnight(before.getTime() / 1000);
  await page.clock.install({ time: before });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`${origin}/apps/sharpening?guild=${guild}`);
  await page.getByText("Nothing tonight", { exact: true }).waitFor();
  await page.getByText("Mon Feb 4", { exact: true }).first().waitFor();
  await page.getByRole("button", { name: /Saturday skate/ }).click();
  await by("button", "Go to bench").waitFor();
  // The session's action comes clear of the pinned navigation on a short phone.
  for (const [width, height] of [
    [667, 375],
    [568, 320],
  ]) {
    await page.setViewportSize({ width, height });
    for (const scale of [100, 200]) {
      await page.evaluate(async (size) => {
        document.documentElement.style.fontSize = `${size}%`;
        await document.fonts.ready;
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
      }, scale);
      assert.ok(
        await by("button", "Go to bench").evaluate((action) => {
          action.scrollIntoView({ block: "center", behavior: "instant" });
          const box = action.getBoundingClientRect();
          const header = document.querySelector("header");
          // The pinned places are a bar or a rail; the hit test below covers either.
          return (
            box.top >= header.getBoundingClientRect().bottom &&
            box.bottom <= innerHeight &&
            action.contains(
              document.elementFromPoint(
                box.left + box.width / 2,
                box.top + box.height / 2,
              ),
            )
          );
        }),
        `Go to bench at ${width} × ${height}, ${scale}% text`,
      );
    }
  }
  await page.evaluate(() => {
    document.documentElement.style.removeProperty("font-size");
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.fastForward(90_000);
  await by("button", "Scan").waitFor();
  await heading(current);

  const second = new Date(before.getTime() + 86_400_000);
  overnight(second.getTime() / 1000);
  await page.clock.setSystemTime(second);
  await page.goto(`${origin}/apps/sharpening?guild=${guild}&event=${next.id}`);
  await heading(next);
  await page.keyboard.press("/");
  const search = by("searchbox", "Name, number or team", manual);
  await search.waitFor();
  await page.clock.fastForward(90_000);
  await search.waitFor();
  await page.keyboard.press("Escape");
  await heading(next);

  // Two authorized servers on the actual Grind and Front Office hosts.
  const fixture = JSON.parse(
    await readFile(
      new URL("../test/fixtures/dashboard.json", import.meta.url),
      "utf8",
    ),
  );
  const preview = new URL(origin);
  preview.hostname = "sharpen.localhost";
  const grind = publicUrl(`/apps/sharpening?guild=${guild}`, preview.origin);
  const first = fixture.sessions[0];
  await page.route("**/api/dashboard**", (route) =>
    route.fulfill({
      json: {
        ...fixture,
        enabledModules: ["sharpening"],
        actor: {
          ...fixture.actor,
          admin: false,
          manager: false,
          canSwitchModules: false,
        },
        sessions: [
          { ...first, ...current },
          {
            ...first,
            ...next,
            description: "Morning skate",
            startsAt: current.startsAt - 86_400,
          },
        ],
      },
    }),
  );
  await page.route("**/api/tours**", (route) =>
    route.fulfill({
      json: { progress: {}, available: [], csrf: fixture.csrf },
    }),
  );
  await page.goto(grind);
  await heading(current);
  const picker = by("dialog", "Session");
  const choose = async (name) => {
    await click("Session");
    await picker.getByRole("button", { name }).click();
    await picker.waitFor({ state: "hidden" });
  };
  await choose(/Evening skate/);
  await heading(next);
  await click("Everything", places);
  await by("link", "Walk-in", everything).click();
  await by("heading", "Walk-in").waitFor();
  const attached = () => new URL(page.url()).searchParams.get("event");
  assert.equal(attached(), next.id);
  await page.reload();
  await by("heading", "Walk-in").waitFor();
  assert.equal(attached(), next.id);
  await choose("No session");
  await page.waitForURL((url) => !url.searchParams.has("event"));
  await choose(/Saturday skate/);
  await page.waitForURL((url) => url.searchParams.get("event") === current.id);
  await by("link", /^Next/, places).click();
  await heading(current);
  for (const [label, path, title] of [
    ["Hollows", "hollows", "Hollows"],
    [/^Sessions( \d+ ahead)?$/, "sessions", /^Sessions/],
    ["Reports", "reports", "Reports"],
    ["Hollow requests", "requests", "Hollow requests"],
  ]) {
    await click("Everything", places);
    await by("link", label, everything).click();
    await by("heading", title).waitFor();
    const url = new URL(page.url());
    assert.equal(
      url.origin + url.pathname,
      publicUrl(`/apps/sharpening/${path}`, preview.origin),
    );
    assert.equal(url.searchParams.get("guild"), guild);
    assert.equal(await by("button", "Schedule").count(), 0);
    await places.waitFor();
    if (path === "history") {
      await page.getByText("Morning skate", { exact: true }).waitFor();
      assert.equal(
        await page.getByText(current.description, { exact: true }).count(),
        0,
      );
    }
    await page.goBack();
    await heading(current);
    await by("button", "My account, Jamie 00").waitFor();
  }
  // A direct scheduling path cannot make a read on behalf of a non-scheduler.
  const privateReads = [];
  const observe = (request) => {
    if (
      ["/api/dashboard", "/api/sharpening-events"].includes(
        new URL(request.url()).pathname,
      )
    )
      privateReads.push(request.url());
  };
  page.on("request", observe);
  for (const path of ["schedule", "import"]) {
    await page.goto(
      publicUrl(`/apps/sharpening/${path}?guild=${guild}`, preview.origin),
    );
    await page.getByText("Scheduling access required").waitFor();
    assert.equal(await by("button", "Schedule").count(), 0);
  }
  page.off("request", observe);
  assert.deepEqual(privateReads, []);
  await page.goto(
    publicUrl(`/apps/sharpening?guild=${guild}&walkin=1`, preview.origin),
  );
  await by("heading", "Walk-in").waitFor();
  assert.equal(attached(), null);
  assert.equal(new URL(page.url()).pathname, "/apps/sharpening/walk-in");
  await page.goto(
    publicUrl(
      `/apps/sharpening/walk-in?guild=${guild}&event=old`,
      preview.origin,
    ),
  );
  await page.getByText("Closed", { exact: true }).waitFor();
  await by("button", "Switch session").waitFor();
  assert.equal(await by("button", "Scan").count(), 0);
  await by("link", "Walk-in", page.getByRole("main")).first().click();
  await by("button", "Scan").waitFor();
  assert.equal(new URL(page.url()).searchParams.has("event"), false);

  // Just after rink midnight, a slow phone still sees yesterday. A fast
  // one thinks the active session has ended and opens the later one.
  const active = current.startsAt + 60;
  let resume;
  await page.route("**/api/profile?*", async (route) => {
    if (resume) await resume.promise;
    return staffProfile(route, ["sharpening"], {
      ...sharpener,
      now: active,
      timeZone: zone,
    });
  });
  for (const offset of [3600, -3600]) {
    await page.clock.setSystemTime((active + offset) * 1000);
    await page.goto(grind);
    const scan = by("button", "Scan");
    await scan.waitFor();
    assert.ok(await by("heading", current.description).isVisible());
    assert.ok(await scan.isVisible());
  }

  // Correcting the slow phone on wake must not close an active search,
  // even while the fresh club time is in flight.
  await page.route("**/api/profiles?*", (route) =>
    route.fulfill({ json: { profiles: [] } }),
  );
  await page.keyboard.press("/");
  await search.fill("Kim");
  await manual.getByText("No players match").waitFor();
  resume = Promise.withResolvers();
  const pending = page.waitForRequest("**/api/profile?*");
  await page.clock.setSystemTime(active * 1000);
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
  );
  const request = await pending;
  const checkSearch = async () => {
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.ok(await search.isVisible());
    assert.equal(await search.inputValue(), "Kim");
  };
  try {
    await checkSearch();
  } finally {
    resume.resolve();
  }
  await (await request.response()).finished();
  await checkSearch();
  // The first pending slot belongs to the full roster. Changes from another
  // sharpener must preserve this person's draft or show its real receipt.
  const skaters = ["Sam Chen", "Priya Shah", "Noel Lewis"].map((name, i) => ({
    user_id: `10000000000000011${i}`,
    name,
    number: ["0", "00", "41"][i],
    slot: 3 + i,
    hollow_id: "radius-1_2",
    hollow_change: 0,
    completed_at: null,
    actual_cycles_per_blade: null,
    actual_hollow_id: null,
    actual_pairs: null,
    outcome: null,
    session_id: current.id,
    description: current.description,
    session_starts_at: current.startsAt,
    starts_at: current.startsAt + (3 + i) * 300,
  }));
  await page.route("**/api/event-roster**", (route) =>
    route.fulfill({
      json: {
        ...current,
        timeZone: zone,
        slotMinutes: 5,
        capacity: 8,
        workOpen: true,
        status: "scheduled",
        offers: { sent: 0, reserved: 0, open: 0 },
        reservations: skaters,
        walkups: [],
        walkIns: [],
        order: skaters.filter((s) => !s.completed_at).map((s) => s.user_id),
      },
    }),
  );
  const directory = [...skaters];
  await page.route("**/api/profile?*", (route) => {
    const id = new URL(route.request().url()).searchParams.get("id");
    if (!id) return route.fallback();
    const person = directory.find((s) => s.user_id === id);
    assert.ok(person);
    return route.fulfill({
      json: {
        guildId: guild,
        ...sharpener,
        enabledModules: ["sharpening"],
        timeZone: zone,
        csrf: fixture.csrf,
        hollows: fixture.hollows,
        profile: {
          discord_id: id,
          discord_name: person.name,
          name: person.name,
          person: { name: person.name, number: person.number },
          preferred_hollow: person.hollow_id,
          current_hollow: person.hollow_id,
          reservations: skaters.includes(person) ? [person] : [],
          history: [],
        },
      },
    });
  });
  const changes = [];
  await page.route("**/api/profile-action**", (route) => {
    changes.push(route.request().postDataJSON());
    return route.fulfill({ status: 400, json: { error: "Unexpected edit." } });
  });
  await page.goto(grind);
  const strip = (name) =>
    page.getByRole("button", { name: new RegExp(name) }).first();
  const pair = (name) =>
    page.getByRole("heading", { name: new RegExp(name) }).first();
  const passes = page.getByLabel("Passes per blade", { exact: true });
  const sharpened = by("button", "Sharpened");
  const complete = (player) =>
    Object.assign(player, {
      completed_at: active * 1000,
      outcome: "sharpened",
      actual_hollow_id: player.hollow_id,
      actual_cycles_per_blade: 6,
      actual_pairs: 1,
    });
  const refresh = () =>
    page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
    );
  await pair("Sam Chen").waitFor();
  await sharpened.waitFor();
  await strip("Noel Lewis").click();
  await passes.fill("13");
  complete(skaters[0]);
  await refresh();
  await strip("1 done").waitFor();
  assert.equal(await passes.inputValue(), "13");
  // The line comes to where the last press was: at once, that is the second half of a double tap.
  await page.waitForTimeout(400);
  await strip("Priya Shah").click();
  await click("Change hollow");
  const hollows = page.getByRole("dialog", { name: /’s hollow$/ });
  // The sheet takes no press in the first moment it opens, as a hand never gives one.
  await page.waitForTimeout(400);
  await hollows.getByRole("button", { name: /^5\/8/ }).first().click();
  await hollows.waitFor({ state: "hidden" });
  await page.getByText("Changed", { exact: true }).waitFor();
  await page.getByRole("button", { name: /^Sharpened at 5\/8/ }).waitFor();
  complete(skaters[1]);
  await refresh();
  await strip("2 done").waitFor();
  assert.equal(await strip("Priya Shah").count(), 0);
  assert.equal(await passes.inputValue(), "13");
  skaters.pop();
  await refresh();
  await page.getByText("All pairs done", { exact: true }).waitFor();
  assert.equal(await sharpened.count(), 0);
  assert.deepEqual(changes, []);

  // A scanner review stays until its save is over, whatever is pressed.
  const code = "0123456789AB";
  skaters.push(directory[2]);
  await page.route("**/api/label?*", (route) =>
    route.fulfill({ json: { guildId: guild } }),
  );
  await page.route("**/api/label-details?*", (route) =>
    route.fulfill({
      json: {
        guildId: guild,
        label: { code },
        profile: { discord_id: directory[2].user_id },
      },
    }),
  );
  const saving = Promise.withResolvers();
  await page.route("**/api/profile-action**", async (route) => {
    await saving.promise;
    return route.fulfill({
      json: { saved: true, completedAt: active * 1000 },
    });
  });
  const noel = by("dialog", "Noel Lewis");
  // Entering a code and reading a photo are the scanner's.
  const openScanner = () =>
    by("button", "Scan").or(by("link", "Scan")).first().click();
  const inScanner = (name) =>
    page.getByRole("button", { name }).filter({ visible: true }).first();
  const lookUpNoel = async () => {
    await page.goto(grind);
    await openScanner();
    await inScanner(/^(Enter code|Code)$/).click();
    const typed = by("dialog", "Enter code");
    await typed.getByRole("textbox").fill(code);
    await click("Look up", typed);
  };
  await lookUpNoel();
  const [edit] = await Promise.all([
    page.waitForRequest("**/api/profile-action**"),
    click("Sharpened", noel),
  ]);
  assert.equal(edit.postDataJSON().profileId, directory[2].user_id);
  // Back is refused while the sheet saves; it shuts the sheet once that is over.
  await noel.getByRole("button", { name: "Close", disabled: true }).waitFor();
  await page.goBack();
  assert.ok(await noel.isVisible());
  complete(directory[2]);
  saving.resolve();
  await page.getByText(asSaid("Noel Lewis · Sharpened.")).waitFor();
  if (await noel.isVisible()) await page.goBack();
  await noel.waitFor({ state: "hidden" });
  // A pair recorded from the scanner has its Undo too.
  // Its answer first: the next route would else take this request for a correction.
  const [answered] = await Promise.all([
    page.waitForResponse("**/api/profile-action**"),
    by("button", "Undo").click(),
  ]);
  const undone = answered.request();
  assert.equal(undone.postDataJSON().action, "profile-undo");
  assert.equal(undone.postDataJSON().profileId, directory[2].user_id);
  assert.equal(undone.postDataJSON().completedAt, active * 1000);

  // Correcting to sharpened on another hollow asks before it writes.
  const noelPair = directory[2];
  // Another pair waits, so the bench keeps its tools.
  Object.assign(directory[0], { completed_at: null, outcome: null });
  const booked = { ...noelPair };
  Object.assign(noelPair, {
    completed_at: active * 1000,
    outcome: "not-sharpened",
    actual_hollow_id: null,
    actual_cycles_per_blade: 0,
    actual_pairs: 0,
  });
  const corrections = [];
  await page.route("**/api/profile-action**", (route) => {
    corrections.push(route.request().postDataJSON());
    return route.fulfill({
      json: { saved: true, completedAt: active * 1000 },
    });
  });
  await lookUpNoel();
  await click("Correct", by("dialog", "Noel Lewis’s receipt"));
  const fixing = by("dialog", "Correct Noel Lewis");
  await click("Hollow", fixing);
  await fixing.getByRole("button", { name: /^5\/8/ }).first().click();
  await click("Sharpened", fixing);
  const asks = by("dialog", "Hollow changed");
  await asks.waitFor();
  assert.equal(corrections.length, 0);
  await Promise.all([
    page.waitForResponse("**/api/profile-action**"),
    asks.getByRole("button", { name: /^Confirm .+″$/ }).click(),
  ]);
  assert.equal(corrections[0].correct, true);
  assert.equal(corrections[0].hollowChangeConfirmed, true);
  await asks.waitFor({ state: "hidden" });
  // The scanner it was entered from is still open beneath.
  await fixing.waitFor({ state: "hidden" });
  await click("Stop");
  // Its sheets shut by steps back, which would cancel a goto begun before they land.
  await page.waitForFunction(
    () => !history.state?.layers && !history.state?.workDialog,
  );

  // A reservation that moves while its pair is open leads back, not to a
  // retry that could never clear.
  Object.assign(noelPair, booked, { completed_at: null, outcome: null });
  await lookUpNoel();
  await noel.getByRole("button", { name: "Sharpened", exact: true }).waitFor();
  noelPair.slot += 1;
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
  );
  await noel.getByText("This reservation changed", { exact: true }).waitFor();
  assert.equal(
    await noel.getByRole("button", { name: /^(Retry|Try again)$/ }).count(),
    0,
  );
  await click("Back", noel);
  await noel.waitFor({ state: "hidden" });
  noelPair.slot = booked.slot;
  await page.goto(grind);
  await click("Everything", places);
  await by("link", /^Sessions( \d+ ahead)?$/, everything).click();
  await by("heading", /^Sessions/)
    .first()
    .waitFor();

  // A refused Undo says so.
  for (const skater of skaters)
    Object.assign(skater, { completed_at: null, outcome: null });
  const sent = [];
  let down = false;
  await page.route("**/api/profile-action**", (route) => {
    const body = route.request().postDataJSON();
    sent.push(body);
    if (down) return route.abort();
    if (body.action === "profile-undo")
      return route.fulfill({
        status: 409,
        json: { error: "Too late to undo." },
      });
    complete(skaters.find((s) => s.user_id === body.profileId));
    return route.fulfill({
      json: { saved: true, completedAt: active * 1000 },
    });
  });
  await page.goto(grind);
  await sharpened.click();
  await by("button", "Undo").click();
  await page.getByText(asSaid("Too late to undo.")).first().waitFor();

  // Without a signal a pair is not held back to record later, unasked. It
  // says it was not saved, and the retry carries the same request.
  await page.goto(grind);
  await sharpened.waitFor();
  down = true;
  await page.context().setOffline(true);
  sent.length = 0;
  await sharpened.click();
  await page.getByText("Couldn’t save", { exact: true }).waitFor();
  assert.equal(sent.length, 1);
  down = false;
  await page.context().setOffline(false);
  await click("Try again");
  await strip("1 done").waitFor();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].requestId, sent[0].requestId);

  const reset = () => {
    for (const skater of skaters)
      Object.assign(skater, {
        completed_at: null,
        outcome: null,
        actual_hollow_id: null,
      });
  };

  // Waiting pairs have headings too; only one block is the open one.
  const front = ({ user_id }) =>
    page.locator(`[data-job="pair-${user_id}"][data-form="open"]`);
  // A save that fails after its pair was left says whose, and leads back to it
  // with what was set.
  reset();
  const failing = Promise.withResolvers();
  await page.route("**/api/profile-action**", async (route) => {
    await failing.promise;
    return route.fulfill({ status: 500, json: { error: "Down" } });
  });
  await page.goto(grind);
  await sharpened.waitFor();
  await passes.fill("13");
  await Promise.all([
    page.waitForRequest("**/api/profile-action**"),
    sharpened.click(),
  ]);
  await strip("Noel Lewis").click();
  await front(skaters[2]).waitFor();
  failing.resolve();
  await page.getByText("Sam Chen, not saved", { exact: true }).waitFor();
  await click("Open");
  await front(skaters[0]).waitFor();
  assert.equal(await passes.inputValue(), "13");

  // A changed hollow is confirmed before it is written.
  reset();
  const writes = [];
  await page.route("**/api/profile-action**", (route) => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({
      json: { saved: true, completedAt: active * 1000 },
    });
  });
  await page.goto(grind);
  await sharpened.waitFor();
  await click("Change hollow");
  await page.waitForTimeout(400);
  await hollows.getByRole("button", { name: /^5\/8/ }).first().click();
  await hollows.waitFor({ state: "hidden" });
  // One press records another hollow, and nothing is asked.
  await Promise.all([
    page.waitForResponse("**/api/profile-action**"),
    page.getByRole("button", { name: /^Sharpened at 5\/8/ }).click(),
  ]);
  assert.equal(writes[0].hollowChangeConfirmed, true);

  // A walk-in is the open pair once added, however slowly the roster answers.
  reset();
  const ada = {
    user_id: "100000000000000119",
    name: "Ada Park",
    number: "7",
    hollow_id: "radius-1_2",
    completed_at: null,
    outcome: null,
  };
  directory.push(ada);
  const joined = Promise.withResolvers();
  let added = false;
  await page.route("**/api/profiles?*", (route) =>
    route.fulfill({
      json: {
        teams: [],
        total: 1,
        profiles: [
          {
            discord_id: ada.user_id,
            name: ada.name,
            person: { name: ada.name, number: ada.number },
            preferred_hollow: ada.hollow_id,
            current_hollow: ada.hollow_id,
          },
        ],
      },
    }),
  );
  await page.route("**/api/event-roster**", async (route) => {
    if (added) await joined.promise;
    return route.fulfill({
      json: {
        ...current,
        timeZone: zone,
        slotMinutes: 5,
        capacity: 8,
        workOpen: true,
        status: "scheduled",
        offers: { sent: 0, reserved: 0, open: 0 },
        reservations: skaters,
        walkups: [],
        walkIns: added ? [ada] : [],
        order: [...skaters, ...(added ? [ada] : [])].map((s) => s.user_id),
      },
    });
  });
  await page.route("**/api/profile-action**", (route) => {
    added = true;
    return route.fulfill({ json: { saved: true } });
  });
  await page.goto(grind);
  await sharpened.waitFor();
  await click("Everything", places);
  await by("link", "Walk-in", everything).click();
  await page.getByRole("textbox", { name: "Jersey number" }).fill("7");
  await click("Add Ada Park");
  await page.getByText("Ada Park is on the bench").waitFor();
  await page.waitForTimeout(500);
  joined.resolve();
  await front(ada).waitFor();

  // A label opened by its address, with a session behind: each button opens what it says.
  const labelled = publicUrl(`/s/${code}?guild=${guild}`, preview.origin);
  const scanner = async () => {
    // A session once taken is remembered, and the page would no longer ask.
    await page.evaluate(() => {
      sessionStorage.clear();
      localStorage.clear();
    });
    await page.goto(grind);
    await openScanner();
  };
  await scanner();
  await inScanner(/^(Enter code|Code)$/).click();
  await by("dialog", "Enter code").getByRole("textbox").waitFor();
  await scanner();
  const [chosen] = await Promise.all([
    page.waitForEvent("filechooser"),
    inScanner(/^(Photo|Scan image|Image)$/).click(),
  ]);
  assert.ok(chosen);

  // At 200% text on the narrowest phone the big button keeps its word whole.
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto(grind);
  await sharpened.waitFor();
  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
  // Nor does the pass count run under the minus and plus buttons.
  assert.ok(
    await page.locator(".grind-bench__passes").evaluate((stepper) => {
      const [less, more] = [...stepper.querySelectorAll("button")].map((key) =>
        key.getBoundingClientRect(),
      );
      return [...stepper.querySelectorAll("input, label span")].every(
        (part) => {
          const box = part.getBoundingClientRect();
          return box.left >= less.right && box.right <= more.left;
        },
      );
    }),
  );
  assert.equal(
    await sharpened.evaluate((button) => {
      const range = document.createRange();
      range.selectNodeContents(button);
      return range.getClientRects().length;
    }),
    1,
  );
  assert.deepEqual(failures, []);
  await checkGrindTools(browser, preview.origin, fixture);
} finally {
  await browser.close();
}
