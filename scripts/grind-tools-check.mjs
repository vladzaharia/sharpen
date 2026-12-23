import assert from "node:assert/strict";
import { publicUrl } from "../src/hosts.ts";
import { openClubs } from "./account-controls.mjs";
import { checkGrindLabels } from "./grind-labels-check.mjs";
import { checkGrindReports } from "./grind-reports-check.mjs";
import { checkGrindStock } from "./grind-stock-check.mjs";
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
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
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
    await by("button", "Schedule").click();
    const form = by("form", "New session");
    await form.waitFor();
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.equal(new URL(page.url()).pathname, "/apps/sharpening/schedule");
    const create = by("button", "Schedule", form);
    await create.click();
    assert.deepEqual(writes, []);
    await field("description", form).fill("Open skate");
    await field("date", form).fill("2030-03-10");
    await field("time", form).fill("02:30");
    await create.click();
    await form.getByText(/Clocks skip this time/).waitFor();
    assert.equal(await form.getByText(/daylight-saving/).count(), 0);
    assert.deepEqual(writes, []);
    await field("date", form).fill("2030-02-03");
    await field("time", form).fill("18:00");
    await field("slots", form).fill("12");
    await by("combobox", "Repeat", form).selectOption("weekly");
    await by("combobox", "Ends", form).selectOption("count");
    await by("spinbutton", "Total", form).fill("9");
    await form.locator(".grind-preview summary").click();
    await form.getByText("7:36 PM PST", { exact: true }).waitFor();
    await form.getByText("Feb 3 · 5:25 PM PST", { exact: true }).waitFor();
    assert.equal(await form.getByRole("listitem").count(), 3);
    await form.getByText("Priority booking", { exact: true }).click();
    await field("priorityRoleId", form).selectOption(dashboard.roles[0].id);
    await create.click();
    await form.getByText(/opening time together/).waitFor();
    assert.deepEqual(writes, []);
    await field("publicAt", form).fill("2030-02-02T09:00");
    failure = { status: 503, message: "No reply. Try again." };
    await create.click();
    await form.getByText(failure.message).waitFor();
    assert.equal(await field("description", form).inputValue(), "Open skate");
    assert.equal(writes.length, 1);
    assert.equal(writes[0].sessions.length, 1);
    assert.equal(writes[0].sessions[0].publicAt, "2030-02-02 09:00");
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
    await by("heading", "Sessions").waitFor();
    await page.getByText("5 sessions scheduled.", { exact: true }).waitFor();
    assert.deepEqual(writes[0], writes[1]);
    await page.getByText("Open skate", { exact: true }).first().waitFor();
    assert.equal(await page.getByText(/No (upcoming )?sessions/).count(), 0);

    await page.goto(url("import"));
    const paste = by("form", "Import schedule");
    const rows =
      "2030-03-01 | 17:00 | Team game | 9\n\n2030-03-02 | 19:00 | Open skate | ";
    const submit = by("button", "Import", paste);
    await field("schedule", paste).fill(`${rows}15`);
    await submit.click();
    await paste.getByText(/Line 3:.*14 slots/).waitFor();
    assert.equal(writes.length, 2);
    assert.equal(await field("schedule", paste).inputValue(), `${rows}15`);
    await field("schedule", paste).fill(`${rows}10`);
    failure = { status: 400, message: "Choose a Discord channel." };
    await submit.click();
    await paste.getByText(failure.message).waitFor();
    assert.equal(await field("schedule", paste).inputValue(), `${rows}10`);
    assert.equal(writes[2].sessions.length, 2);
    failure = undefined;
    result = () => ({ created: 2 });
    await submit.click();
    await page.getByText("2 sessions scheduled.", { exact: true }).waitFor();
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
    const upcoming = by("list", "Upcoming sessions");
    await upcoming.waitFor();
    assert.deepEqual(
      await upcoming.locator(".list-row__name").allTextContents(),
      ["Called off", "Friday practice", "Holiday skate"],
    );
    await by("button", "Past").click();
    await by("list", "Past sessions").getByText("Sunday night").waitFor();
    await upcoming.waitFor({ state: "hidden" });
    await by("button", "All").click();
    await by("searchbox", "Search sessions").fill("Missing");
    await by("button", "Clear search").click();
    await upcoming.getByRole("button", { name: /^Called off,/ }).click();
    const cancelledDetails = by("dialog", "Called off");
    await cancelledDetails.waitFor();
    assert.equal(await cancelledDetails.getByRole("link").count(), 0);
    await page.goBack();
    await cancelledDetails.waitFor({ state: "hidden" });
    await upcoming.getByRole("button", { name: /^Friday practice,/ }).click();
    const details = by("dialog", "Friday practice");
    await details.waitFor();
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
    const open = by("link", "Open session", details);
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
    await details.getByText(failure.message).waitFor();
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
    await by("button", "More for Friday practice", details).click();
    await by("menuitem", "Edit session").click();
    const edit = by("dialog", "Edit session");
    await edit.waitFor();
    assert.ok(await field("channelId", edit).isDisabled());
    await field("description", edit).fill("Winter skate");
    await field("slots", edit).fill("8");
    const beforeInvalid = writes.length;
    await by("button", "Save", edit).click();
    await edit.getByText("Slot 9 is booked.", { exact: true }).waitFor();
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
      await edit.getByText(warning).waitFor();
      assert.ok(
        await time.evaluate((input) => input === document.activeElement),
      );
      assert.equal(writes.length, beforeInvalid);
      await date.fill(beforeDate);
      await edit.getByText(warning).waitFor({ state: "hidden" });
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
      await page.waitForFunction(
        (wide) =>
          (getComputedStyle(document.querySelector(".session-directory"))
            .getPropertyValue("--sessions-inline")
            .trim() ===
            "1") ===
          wide,
        width > 1000,
      );
      await by("button", "Keep my edits", edit).click({ trial: true });
      assert.equal(
        await field("description", edit).inputValue(),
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
      await by("button", "More for Winter skate").click();
      await by("menuitem", "Cancel session").click();
      const dialog = by("dialog", "Cancel session");
      await dialog.waitFor();
      await by("combobox", "Cancel", dialog).selectOption("following");
      return dialog;
    };
    const beforeCancel = writes.length;
    await by("button", "Keep session", await cancelSession()).click();
    await by("dialog", "Cancel session").waitFor({ state: "hidden" });
    assert.equal(writes.length, beforeCancel);
    const cancel = await cancelSession();
    failure = { status: 400, message: "Session is unavailable." };
    await by("button", "Cancel this and following", cancel).click();
    await cancel.getByText(failure.message).waitFor();
    assert.equal(
      await by("combobox", "Cancel", cancel).inputValue(),
      "following",
    );
    assert.equal(writes.at(-1).scope, "following");
    failure = undefined;
    await page.goBack();
    await cancel.waitFor({ state: "hidden" });

    session.messageId = null;
    await reload();
    await by("button", "More for Winter skate").click();
    await by("menuitem", "Change channel").click();
    const move = by("dialog", "Change channel");
    await field("channelId", move).selectOption(otherChannel.id);
    result = (body) => {
      session.channelId = body.channelId;
      return { saved: true };
    };
    await by("button", "Change channel", move).click();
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
    await by("button", "Blue Ice", by("region", "Switch club")).click();
    await page.waitForURL(
      (target) => target.searchParams.get("guild") === other,
    );
    await by("heading", "Sessions").waitFor();
    await page.getByText("No sessions scheduled.").waitFor();
    assert.equal(await page.getByText("Winter skate").count(), 0);
    assert.equal(await page.evaluate(() => window.doubled), 0);
    await by("button", "Schedule").click();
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
    await by("link", "Rings", by("navigation", "Everything")).click();
    await by("heading", "Rings").waitFor();
    const destination = page.url();
    scheduled.resolve();
    await page.getByText("1 session scheduled.", { exact: true }).waitFor();
    onAction = undefined;
    assert.equal(page.url(), destination);
    assert.ok(await by("heading", "Rings").isVisible());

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
