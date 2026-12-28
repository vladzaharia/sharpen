import assert from "node:assert/strict";
import { publicUrl } from "../src/hosts.ts";
import { openClubs } from "./account-controls.mjs";
import { checkGrindLabels } from "./grind-labels-check.mjs";
import { checkGrindReports } from "./grind-reports-check.mjs";
import {
  checkGrindStock,
  checkRoomBeside,
  checkUnreadRefresh,
} from "./grind-stock-check.mjs";
import { asSaid } from "./said.mjs";
import { staffProfile } from "./staff-fixture.mjs";

/** Check scheduler + sharpener on the deployed app path, including duplicate delivery. */
export async function checkGrindTools(browser, origin, fixture) {
  const guild = fixture.sessions[0].guildId;
  const other = "100000000000000065";
  const grants = {
    administrator: false,
    manager: false,
    operator: true,
    scheduler: true,
  };
  const servers = [
    { id: guild, name: "North Shore", ...grants },
    { id: other, name: "Blue Ice", ...grants },
  ];
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    // WebKit answers a reload from the worker, past the routes below.
    serviceWorkers: "block",
  });
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  const url = (path, parameters = {}) =>
    publicUrl(
      `/apps/sharpening/${path}?${new URLSearchParams({ guild, ...parameters })}`,
      origin,
    );
  const by = (role, name, root = page) =>
    root.getByRole(role, { name, exact: true });
  const field = (name, root = page) => root.locator(`[name="${name}"]`);
  const now = Date.parse("2030-01-02T00:00:00Z") / 1000;
  const dashboard = structuredClone(fixture);
  Object.assign(dashboard.settings, {
    timeZone: "America/Los_Angeles",
    slotMinutes: 8,
    bookingCloseMinutes: 35,
    maxSlots: 14,
  });
  dashboard.sessions = [];
  const writes = [];
  let failure;
  let result;
  let onAction;
  let dashboardReads = 0;
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const target = new URL(request.url());
    const respond = (json) => route.fulfill({ json });
    switch (target.pathname) {
      case "/api/servers":
      case "/api/profile-servers":
        return respond({ servers });
      case "/api/apps":
        return respond({
          apps: ["sharpening", "player"].map((id) => ({
            id,
            servers: servers.map((server) => ({
              guildId: server.id,
              name: server.name,
            })),
          })),
        });
      case "/api/tours":
        return respond({ progress: {}, available: [], csrf: dashboard.csrf });
      case "/api/profile":
        return staffProfile(route, ["sharpening"], {
          ...grants,
          now,
          timeZone: dashboard.settings.timeZone,
        });
      case "/api/settings":
        if (!grants.operator || request.method() !== "GET") {
          failures.push("Unauthorized settings read");
          return route.abort();
        }
        return respond({
          scope: "posts",
          access: {
            tier: "sharpener",
            sharpener: true,
            organizer: grants.scheduler,
            manager: false,
            administrator: false,
          },
          enabledModules: ["sharpening"],
          settings: { timeZone: dashboard.settings.timeZone },
          actor: dashboard.actor,
          channels: [],
          panels: [],
          csrf: dashboard.csrf,
        });
      case "/api/sharpening-counts":
        return respond({ toGo: null, requests: dashboard.requests.length });
      case "/api/dashboard":
        dashboardReads++;
        return respond(
          target.searchParams.get("guild") === other
            ? { ...dashboard, sessions: [] }
            : dashboard,
        );
      case "/api/action": {
        const body = request.postDataJSON();
        writes.push(body);
        if (onAction) return onAction(route, body);
        failure?.onSend?.();
        if (failure)
          return route.fulfill({
            status: failure.status,
            json: { error: failure.message },
          });
        return respond(result(body));
      }
      default:
        failures.push(`Unexpected ${target.pathname}`);
        return route.abort();
    }
  });
  try {
    await page.goto(url("sessions"));
    await by("link", "Schedule").click();
    const form = page.locator("form.grind-plan__form");
    await form.waitFor();
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.equal(new URL(page.url()).pathname, "/apps/sharpening/schedule");
    const create = by("button", "Schedule", form);
    await create.click();
    await form.getByText("Give it a name").waitFor();
    assert.deepEqual(writes, []);
    await field("description", form).fill("Open skate");
    await field("date", form).fill("2030-03-10");
    await field("time", form).fill("02:30");
    await create.click();
    await form
      .getByText(/Clocks skip this time/)
      .first()
      .waitFor();
    assert.equal(await form.getByText(/daylight-saving/).count(), 0);
    assert.deepEqual(writes, []);
    await field("date", form).fill("2030-11-03");
    await field("time", form).fill("01:30");
    await create.click();
    await form
      .getByText(/This time occurs twice/)
      .first()
      .waitFor();
    assert.deepEqual(writes, []);
    await field("date", form).fill("2030-02-03");
    await field("time", form).fill("18:00");
    await field("slots", form).fill("12");
    await by("radio", "Weekly", form).click();
    await field("end", form).selectOption("count");
    await field("count", form).fill("9");
    const preview = form.locator(".grind-plan__dates");
    await preview.getByText("6:00 PM to 7:36 PM", { exact: true }).waitFor();
    await preview
      .getByText("Bookings close 5:25 PM", { exact: true })
      .waitFor();
    assert.deepEqual(
      await preview.getByRole("listitem").locator("strong").allTextContents(),
      ["Sun Feb 3", "Sun Feb 10", "Sun Feb 17", "Sun Feb 24"],
    );
    await preview
      .getByText("And 5 more, the last Sun Mar 31", { exact: true })
      .waitFor();
    await form.getByLabel("Time", { exact: true }).waitFor();
    await form.getByText("Priority booking", { exact: true }).click();
    await field("priorityRoleId", form).click();
    const books = by("dialog", "Books first");
    await books
      .getByRole("radio", { name: `@${dashboard.roles[0].name}` })
      .check();
    await by("button", "Done", books).click();
    await create.click();
    await form.getByText("Say when it opens to everyone").first().waitFor();
    assert.deepEqual(writes, []);
    await field("publicDate", form).fill("2030-02-02");
    await field("publicTime", form).fill("09:00");
    failure = { status: 503, message: "No reply. Try again." };
    await create.click();
    await form.getByText(asSaid(failure.message)).waitFor();
    assert.equal(await field("description", form).inputValue(), "Open skate");
    assert.equal(await field("count", form).inputValue(), "9");
    assert.equal(writes.length, 1);
    assert.equal(writes[0].sessions.length, 1);
    assert.equal(writes[0].sessions[0].publicAt, "2030-02-02 09:00");
    assert.equal(writes[0].sessions[0].priorityRoleId, dashboard.roles[0].id);
    assert.deepEqual(writes[0].repeat.end, { kind: "count", count: 9 });
    failure = undefined;
    result = (body) => {
      dashboard.sessions = [
        {
          ...fixture.sessions[0],
          description: body.sessions[0].description,
          startsAt: now + 86400,
        },
      ];
      return { created: 5 };
    };
    await create.click();
    await page
      .getByRole("heading", { name: /^Sessions/ })
      .first()
      .waitFor();
    await page.getByText(asSaid("5 sessions scheduled.", true)).waitFor();
    assert.deepEqual(writes[0], writes[1]);
    await page.getByText("Open skate", { exact: true }).first().waitFor();
    assert.equal(
      await page
        .getByText(/^(None yet|None ahead|No upcoming sessions)$/)
        .count(),
      0,
    );

    await page.goto(url("import"));
    const paste = page.locator("form.grind-plan__form");
    const rows =
      "2030-03-01 | 17:00 | Team game | 9\n\n2030-03-02 | 19:00 | Open skate | ";
    const submit = by("button", "Import", paste);
    await field("schedule", paste).fill(`${rows}15`);
    await paste.getByText("1 line to fix", { exact: true }).waitFor();
    await paste.getByText("Slots go from 1 to 14", { exact: true }).waitFor();
    await by("button", "Fix line 3", paste).waitFor();
    assert.ok(await submit.isDisabled());
    assert.equal(writes.length, 2);
    assert.equal(await field("schedule", paste).inputValue(), `${rows}15`);
    await field("schedule", paste).fill(`${rows}10`);
    failure = { status: 400, message: "Choose a Discord channel." };
    await submit.click();
    await paste.getByText(asSaid(failure.message)).waitFor();
    assert.equal(await field("schedule", paste).inputValue(), `${rows}10`);
    assert.equal(writes[2].sessions.length, 2);
    failure = undefined;
    result = () => ({ created: 2 });
    await submit.click();
    await page.getByText(asSaid("2 sessions scheduled.", true)).waitFor();
    assert.notEqual(writes[2].requestId, writes[3].requestId);
    // A visible row keeps its own actions and the editor keeps its original
    // comparison values across an unrelated refresh.
    const session = {
      ...fixture.sessions[0],
      startsAt: now + 15 * 86400,
      seriesId: "open-series",
      slotMinutes: 8,
      capacity: 12,
      description: "Friday practice",
      publishAt: now,
      messageId: null,
      deliveryActive: 0,
      deliveryAttempts: 3,
      deliveryError: "Post failed",
      reservations: fixture.sessions[0].reservations
        .slice(0, 2)
        .map((row, index) => ({ ...row, slot: index ? 8 : 2 })),
    };
    const later = {
      ...session,
      description: "Holiday skate",
      id: "100000000000000129",
      startsAt: now + 18 * 86400,
      messageId: "100000000000000071",
      deliveryError: null,
    };
    const cancelled = {
      ...session,
      id: "100000000000000130",
      description: "Called off",
      cancelled: true,
    };
    const prior = {
      ...session,
      id: "100000000000000128",
      description: "Sunday night",
      startsAt: now - 86400,
    };
    dashboard.sessions = [later, prior, cancelled, session];
    const otherChannel = { id: "100000000000000094", name: "Practice" };
    dashboard.channels.push(otherChannel);
    const reload = () =>
      Promise.all([
        page.waitForResponse("**/api/dashboard**"),
        page.evaluate(() =>
          document.dispatchEvent(
            new Event("visibilitychange", { bubbles: true }),
          ),
        ),
      ]);
    await page.goto(url("sessions"));
    // The next session stands on the page's face; the rest are listed under it.
    const band = page.locator(".grind-sessions__next");
    // Its name and day are the page's name, its figure stands right under them.
    await page
      .locator("h1")
      .filter({ hasText: /^Friday practice/ })
      .waitFor();
    // One number of sessions ahead, wherever it is written.
    const written = await page
      .getByRole("heading", { name: /^Sessions \d+ ahead$/ })
      .innerText();
    const chip = await page
      .getByRole("button", { name: /^Upcoming/ })
      .innerText();
    assert.equal(written.match(/\d+/)[0], chip.match(/\d+/)[0]);
    // Import stands beside Schedule, with no menu to open first.
    assert.equal(await by("button", "Session tools").count(), 0);
    const tools = page.locator(".grind-sessions__tools");
    assert.ok(
      (await by("link", "Import", tools).getAttribute("href")).includes(
        "/import",
      ),
    );
    assert.equal(await by("link", "Schedule", tools).count(), 1);
    // A peg shows a number or a hollow, never a dash, and none is cut off.
    const rack = band.locator(".grind-sessions__rack");
    assert.doesNotMatch(await rack.innerText(), /[–—]/);
    assert.ok(
      await rack.evaluate((list) => list.scrollWidth <= list.clientWidth),
    );
    // A phone has Scan in the bar at the bottom, so the head's own is put away.
    const scan = band.getByRole("link", {
      name: "Scan",
      exact: true,
      includeHidden: true,
    });
    assert.equal(await scan.isVisible(), false);
    assert.equal(
      new URL(await scan.getAttribute("href"), page.url()).searchParams.get(
        "scan",
      ),
      "1",
    );
    await by("button", "More", band).click();
    await by("menuitem", "Edit session").waitFor();
    assert.equal(await by("menuitem", "Details").count(), 0);
    await page.keyboard.press("Escape");
    await by("menuitem", "Edit session").waitFor({ state: "hidden" });
    await checkUnreadRefresh(page, "Couldn’t load sessions", band);
    const upcoming = page.locator(".grind-sessions__columns section");
    await upcoming.first().waitFor();
    assert.deepEqual(await upcoming.locator("li strong").allTextContents(), [
      "Called off",
      "Holiday skate",
    ]);
    await page.getByRole("button", { name: /^Past/ }).click();
    await page
      .getByRole("heading", { name: /^Sessions/ })
      .first()
      .waitFor();
    await page.getByText("Sunday night", { exact: true }).waitFor();
    await page.getByText("Called off", { exact: true }).waitFor({
      state: "hidden",
    });
    await page.getByRole("button", { name: /^All/ }).click();
    await by("searchbox", "Find a session").fill("Missing");
    await by("button", "Clear search").click();
    await upcoming
      .getByRole("button", { name: /Called off/ })
      .first()
      .click();
    const cancelledDetails = by("dialog", "Called off");
    await cancelledDetails.waitFor();
    // Booked pegs may lead to the past; nothing may lead to working it.
    assert.equal(
      await cancelledDetails
        .getByRole("link", { name: /^(Go to bench|Results)$/ })
        .count(),
      0,
    );
    await page.goBack();
    await cancelledDetails.waitFor({ state: "hidden" });
    await checkRoomBeside(page, "sessions", () =>
      by("button", "Details", band).click(),
    );
    await by("button", "Details", band).click();
    const details = by("dialog", "Friday practice");
    await details.waitFor();
    // While a post failed, posting it again is what the pane is for.
    assert.ok(
      await by("button", "Repost", details).evaluate((button) =>
        button.classList.contains("button--primary"),
      ),
    );
    const selected = page.url();
    assert.equal(new URL(selected).searchParams.get("session"), session.id);
    await page.goBack();
    await details.waitFor({ state: "hidden" });
    await page.goForward();
    await details.waitFor();
    assert.equal(page.url(), selected);
    await page.addInitScript((address) => {
      if (location.href !== address) return;
      Object.defineProperties(navigator, {
        standalone: { value: true },
        share: {
          value: async ({ url }) => {
            window.sharedSession = url;
          },
        },
      });
    }, selected);
    await page.reload();
    await details.waitFor();
    await by("button", "Share link", details).click();
    assert.equal(await page.evaluate(() => window.sharedSession), selected);
    const open = by("link", "Go to bench", details);
    const bench = new URL(await open.getAttribute("href"), page.url());
    assert.equal(bench.origin, new URL(page.url()).origin);
    assert.equal(bench.searchParams.get("event"), session.id);

    // A refused repost must retire after the next authoritative delivery.
    failure = {
      status: 400,
      message: "This announcement is still retrying.",
      onSend: () => {
        session.deliveryActive = 1;
      },
    };
    await by("button", "Repost", details).click();
    await details.getByText(asSaid(failure.message)).waitFor();
    assert.equal(await by("button", "Repost", details).count(), 0);
    failure = undefined;
    session.messageId = "100000000000000127";
    await reload();
    const discord = by("link", "Open in Discord", details);
    await discord.waitFor();
    assert.ok(
      (await discord.getAttribute("href")).endsWith(`/${session.messageId}`),
    );
    assert.equal(await by("button", "Change channel", details).count(), 0);
    await by("button", "Edit", details).click();
    const edit = by("dialog", "Edit session");
    await edit.waitFor();
    assert.ok(await field("channelId", edit).isDisabled());
    await field("description", edit).fill("Winter skate");
    await field("slots", edit).fill("8");
    const beforeInvalid = writes.length;
    await by("button", "Save", edit).click();
    await edit
      .getByText("Slot 9 is booked, so 9 is the least", { exact: true })
      .waitFor();
    assert.equal(writes.length, beforeInvalid);
    await field("slots", edit).fill("10");
    const date = field("date", edit);
    const time = field("time", edit);
    const beforeDate = await date.inputValue();
    const beforeTime = await time.inputValue();
    for (const [day, hour, warning] of [
      ["2030-03-10", "02:30", /Clocks skip this time/],
      ["2030-11-03", "01:30", /This time occurs twice/],
    ]) {
      await date.fill(day);
      await time.fill(hour);
      await by("button", "Save", edit).click();
      await edit.getByText(asSaid(warning)).waitFor();
      assert.ok(
        await time.evaluate((input) => input === document.activeElement),
      );
      assert.equal(writes.length, beforeInvalid);
      await date.fill(beforeDate);
      await edit.getByText(asSaid(warning)).waitFor({ state: "hidden" });
    }
    await time.fill(beforeTime);
    session.startsAt += 3600;
    await reload();
    await edit.getByText(/This session changed/).waitFor();
    // An unsaved change must remain the top dialog through a fold and
    // return, even when the session behind it changed on the server.
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      // Beside the page when wide, over the whole width on a phone.
      await page.waitForFunction(
        (wide) =>
          document
            .querySelector(".grind-rings-page__pane")
            ?.getBoundingClientRect().left >
            100 ===
          wide,
        width > 1000,
      );
      // A dialog on a phone, the pane beside the page when wide.
      const fold =
        width > 1000 ? page.locator(".grind-rings-page__pane") : edit;
      await fold.getByRole("heading", { name: "Edit session" }).waitFor();
      await by("button", "Keep my edits", fold).click({ trial: true });
      assert.equal(
        await field("description", fold).inputValue(),
        "Winter skate",
      );
    }
    assert.ok(await by("button", "Save", edit).isDisabled());
    assert.equal(await field("description", edit).inputValue(), "Winter skate");
    await by("button", "Keep my edits", edit).click();
    assert.equal(await field("description", edit).inputValue(), "Winter skate");
    assert.equal(await field("time", edit).inputValue(), "17:00");
    result = (body) => {
      session.description = body.description;
      session.capacity = body.slots;
      return { saved: true };
    };
    await by("button", "Save", edit).click();
    await edit.waitFor({ state: "hidden" });
    const updated = by("dialog", "Winter skate");
    await updated.waitFor();
    const saved = writes.at(-1);
    assert.equal(saved.action, "session-edit");
    assert.equal(saved.slots, 10);
    assert.equal(saved.expectedSession.startsAt, session.startsAt);
    assert.equal(saved.expectedSession.messageId, session.messageId);
    assert.equal(Object.hasOwn(saved, "channelId"), false);
    await page.goBack();
    await updated.waitFor({ state: "hidden" });

    // Exit the destructive series dialog without writing, then retain
    // the exact scope through a failed submission.
    const cancelSession = async () => {
      await by("button", "More", band).click();
      await by("menuitem", "Cancel session").click();
      const dialog = by("dialog", /^Cancel .+\?$/);
      await dialog.waitFor();
      await by("radio", "This and following", dialog).click();
      return dialog;
    };
    const beforeCancel = writes.length;
    await by("button", "Keep session", await cancelSession()).click();
    await by("dialog", /^Cancel .+\?$/).waitFor({ state: "hidden" });
    assert.equal(writes.length, beforeCancel);
    const cancel = await cancelSession();
    failure = { status: 400, message: "Session is unavailable." };
    await by("button", "Cancel 2 sessions", cancel).click();
    await cancel.getByText(asSaid(failure.message)).waitFor();
    assert.ok(await by("radio", "This and following", cancel).isChecked());
    assert.equal(writes.at(-1).scope, "following");
    failure = undefined;
    await page.goBack();
    await cancel.waitFor({ state: "hidden" });

    session.messageId = null;
    await reload();
    await by("button", "More", band).click();
    await by("menuitem", "Change channel").click();
    const move = by("dialog", "Change channel");
    await move.getByRole("radio", { name: `#${otherChannel.name}` }).check();
    result = (body) => {
      session.channelId = body.channelId;
      return { saved: true };
    };
    await by("button", "Post there", move).click();
    await move.waitFor({ state: "hidden" });
    assert.equal(writes.at(-1).channelId, otherChannel.id);

    await page.goto(url("schedule"));
    await field("description", form).fill("Draft in North Shore");
    // The name of a page that loads goes in the same step as the page's own arrives.
    await page.evaluate(() => {
      window.doubled = 0;
      const look = () => {
        if (document.querySelectorAll(".shell-shell__main h1").length > 1)
          window.doubled++;
      };
      new MutationObserver(() => queueMicrotask(look)).observe(document.body, {
        childList: true,
        subtree: true,
      });
    });
    await openClubs(page, "North Shore");
    await by("button", "Blue Ice", by("region", "Switch server")).click();
    // A schedule that was begun is asked about before the club changes.
    await by("button", "Discard").click();
    await page.waitForURL(
      (target) => target.searchParams.get("guild") === other,
    );
    await page
      .getByRole("heading", { name: /^Sessions/ })
      .first()
      .waitFor();
    await page.getByText("None yet", { exact: true }).waitFor();
    await by("link", "Import").waitFor();
    assert.equal(await page.getByText("Winter skate").count(), 0);
    assert.equal(await page.evaluate(() => window.doubled), 0);
    await by("link", "Schedule").click();
    await form.waitFor();
    assert.equal(await field("description", form).inputValue(), "");

    // A late schedule receipt must not replace the operator's next page.
    await field("description", form).fill("Blue Ice practice");
    await field("date", form).fill("2030-02-03");
    await field("time", form).fill("18:00");
    await field("slots", form).fill("12");
    const scheduled = Promise.withResolvers();
    onAction = async (route) => {
      await scheduled.promise;
      return route.fulfill({ json: { created: 1 } });
    };
    await Promise.all([page.waitForRequest("**/api/action**"), create.click()]);
    await by("button", "Everything").click();
    await by("link", "Hollows", by("navigation", "Everything")).click();
    await by("heading", "Hollows").waitFor();
    const destination = page.url();
    scheduled.resolve();
    await page.getByText(asSaid("1 session scheduled.", true)).waitFor();
    onAction = undefined;
    assert.equal(page.url(), destination);
    assert.ok(await by("heading", "Hollows").isVisible());

    await checkSessionPage({ page, origin, by, guild, fixture, writes });

    await checkGrindStock({
      page,
      dashboard,
      url,
      by,
      writes,
      action(handler) {
        onAction = handler;
      },
    });
    await checkGrindLabels({ page, origin, guild, url, by });
    await checkGrindReports({
      page,
      origin,
      guild,
      url,
      by,
      dashboard,
      permissions(update) {
        Object.assign(grants, update);
        for (const server of servers) Object.assign(server, update);
      },
      reads: () => dashboardReads,
    });
    assert.deepEqual(failures, []);
  } finally {
    await page.close();
  }
}

/** The session page keeps its own editor: its filter, its totals and its ends. */
async function checkSessionPage({ page, origin, by, guild, fixture, writes }) {
  const HALF = "radius-1_2";
  const session = {
    id: "100000000000000150",
    description: "Recorded skate",
    startsAt: fixture.sessions[0].startsAt,
    slotMinutes: 8,
    capacity: 8,
  };
  const booking = (user_id, name, slot, more) => ({
    user_id,
    name,
    number: String(slot),
    slot,
    hollow_id: HALF,
    hollow_change: 0,
    completed_at: null,
    outcome: null,
    actual_hollow_id: null,
    actual_cycles_per_blade: null,
    actual_pairs: null,
    session_id: session.id,
    description: session.description,
    session_starts_at: session.startsAt,
    starts_at: session.startsAt + slot * 480,
    ...more,
  });
  const done = booking("100000000000000151", "Alex Skater", 1, {
    completed_at: Date.now(),
    outcome: "sharpened",
    actual_hollow_id: HALF,
    actual_cycles_per_blade: 6,
    actual_pairs: 1,
  });
  const waiting = booking("100000000000000152", "Morgan Li", 2);
  let reservations = [done, waiting];
  const roster = (route) =>
    route.fulfill({
      json: {
        ...session,
        timeZone: "America/Los_Angeles",
        status: "scheduled",
        workOpen: true,
        offers: { sent: 0, reserved: 0, open: 0 },
        walkups: [],
        walkIns: [],
        reservations,
        order: reservations
          .filter((row) => !row.completed_at)
          .map((row) => row.user_id),
      },
    });
  const person = (route) => {
    const id = new URL(route.request().url()).searchParams.get("id");
    const row = reservations.find((item) => item.user_id === id);
    if (!row) return route.fallback();
    return route.fulfill({
      json: {
        guildId: guild,
        operator: true,
        enabledModules: ["sharpening"],
        timeZone: "America/Los_Angeles",
        csrf: fixture.csrf,
        hollows: fixture.hollows,
        equipment: {
          id: "blade",
          epoch: 1,
          cyclesPerBlade: 6,
          rings: [{ id: HALF, generation: 1, remaining: 155 }],
        },
        profile: {
          discord_id: id,
          discord_name: row.name,
          name: row.name,
          person: { name: row.name, number: row.number },
          preferred_hollow: HALF,
          current_hollow: HALF,
          reservations: [row],
          history: [],
        },
      },
    });
  };
  const act = (route) => {
    const body = route.request().postDataJSON();
    writes.push(body);
    Object.assign(done, {
      outcome: "not-sharpened",
      actual_hollow_id: null,
      actual_cycles_per_blade: 0,
      actual_pairs: 0,
    });
    return route.fulfill({ json: { saved: true, completedAt: Date.now() } });
  };
  const routes = [
    ["**/api/event-roster**", roster],
    ["**/api/profile?*", person],
    ["**/api/profile-action**", act],
  ];
  for (const [path, handler] of routes) await page.route(path, handler);
  await page.goto(publicUrl(`/events/${session.id}?guild=${guild}`, origin));
  const rings = by("region", "Rings");
  await rings.getByText("1 pair, 12 cycles", { exact: true }).waitFor();
  const show = (name) =>
    page.getByRole("button", { name: new RegExp(`^${name} ?\\d`) }).click();
  const complete = by("button", "Sharpen, Morgan Li");
  await show("Done");
  await complete.waitFor({ state: "hidden" });
  await by("button", "Correct, Alex Skater").click();
  const receipt = by("dialog", "Alex Skater’s receipt");
  const before = writes.length;
  await by("button", "Correct", receipt).click();
  await by(
    "button",
    "Not sharpened",
    by("dialog", "Correct Alex Skater"),
  ).click();
  await receipt.getByText("Not sharpened", { exact: true }).waitFor();
  assert.equal(writes.length, before + 1);
  assert.equal(writes.at(-1).cyclesPerBlade, 0);
  await by("button", "Done", receipt).click();
  await receipt.waitFor({ state: "hidden" });
  // Nothing was ground after all: no ring has turned.
  await rings
    .getByText(/cycles/)
    .first()
    .waitFor({ state: "hidden" });
  await show("All");
  await complete.click();
  const editor = by("dialog", "Morgan Li");
  await editor.waitFor();
  reservations = [done];
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
  );
  await page
    .getByText("This pair is no longer on the list", { exact: true })
    .waitFor();
  await editor.waitFor({ state: "hidden" });
  assert.equal(writes.length, before + 1);
  for (const [path, handler] of routes) await page.unroute(path, handler);
}
