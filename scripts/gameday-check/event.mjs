import assert from "node:assert/strict";
import { Temporal } from "@js-temporal/polyfill";

const at = (iso) => Math.floor(Date.parse(iso) / 1000);
const seed = (id, title, start, end, place = "", version = 1) => ({
  id,
  teamId: "t1",
  title,
  place,
  note: "",
  startsAt: at(start),
  endsAt: at(end),
  cancelled: false,
  version,
});
const PATH = "/api/gameday/bench/events";

/** Team events: the form, refused times, a saved event, an edit, a conflict, a cancel, offline, and a player. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, origin, game } = h;
  const now = at("2026-12-12T18:00:00-08:00");
  /** Serve the events route from a list the check can change. */
  const serve = async (t, state) => {
    t.posts = [];
    await t.page.route(`${origin}${PATH}**`, (route) => {
      const request = route.request();
      if (request.method() === "GET")
        return route.fulfill({
          json: {
            events: state.events,
            mayManage: true,
            timeZone: "America/Los_Angeles",
            csrf: "csrf",
            guildId: h.guildId,
            viewer: t.server.viewer,
          },
        });
      const body = request.postDataJSON();
      t.posts.push(body);
      if (body.team !== "t1")
        return route.fulfill({
          status: 403,
          json: { error: "Captains and Alternates only.", code: "not-captain" },
        });
      if (state.drop) {
        state.drop = false;
        return route.abort();
      }
      const found = state.events.find((item) => item.id === body.eventId);
      if (body.action === "event-add") {
        const when = (time) =>
          Temporal.PlainDateTime.from(`${body.date}T${time}`)
            .toZonedDateTime("America/Los_Angeles")
            .toInstant()
            .toString();
        const made =
          state.events.find((item) => item.id === body.requestId) ??
          seed(
            body.requestId,
            body.title,
            when(body.start),
            when(body.end),
            body.place,
          );
        if (!state.events.includes(made)) state.events.push(made);
        return route.fulfill({
          json: { saved: true, changed: true, current: made },
        });
      }
      if (state.conflict && found) {
        state.conflict = false;
        found.version += 1;
        found.place = "Rink 9";
        found.cancelled = Boolean(state.conflictCancelled);
        return route.fulfill({
          json: { conflict: { current: found, by: "Sam", at: h.now } },
        });
      }
      if (body.action === "event-cancel") found.cancelled = true;
      else {
        found.title = body.title;
        found.place = body.place;
      }
      found.version += 1;
      return route.fulfill({
        json: { saved: true, changed: true, current: found },
      });
    });
  };
  const sent = (t, trigger) => {
    const landed = t.page.waitForRequest(
      (request) =>
        new URL(request.url()).pathname === PATH && request.method() === "POST",
      { timeout: 10_000 },
    );
    return trigger().then(async () => (await landed).postDataJSON());
  };
  const titles = (t) => t.page.locator(".gd-game strong").allTextContents();

  // A player is not offered the form.
  {
    const t = await open(size, (s) => {
      s.teams = [];
    });
    await serve(t, { events: [] });
    await t.page.goto(url());
    await t.page.waitForLoadState("networkidle");
    assert.equal(
      await t.page.getByRole("button", { name: "Add event" }).count(),
      0,
      "a player was offered Add event",
    );
    assert.equal(t.posts.length, 0);
    await t.context.close();
  }

  const state = {
    events: [
      seed(
        "e1",
        "Team dinner",
        "2026-12-20T18:00:00-08:00",
        "2026-12-20T20:00:00-08:00",
        "Luigi's",
      ),
    ],
  };
  const t = await open(size, (s) => {
    s.now = now;
    s.games = [
      game("g2", { startsAt: now + 2 * 86400 }),
      game("g3", { startsAt: now + 5 * 86400 }),
    ];
  });
  await t.page.clock.install({ time: now * 1000 });
  await serve(t, state);
  await t.page.goto(url());
  await t.page
    .getByRole("main")
    .getByRole("heading", { name: "Games" })
    .waitFor();
  await t.page.getByText("Team dinner").waitFor();
  const kind = t.page.locator(".gd-event").first();
  assert.match(
    await kind.locator("small").textContent(),
    /^Event · .* · Luigi's$/,
  );
  assert.equal(
    await t.page.locator(".gd-event svg").count(),
    0,
    "event rows carry no icon",
  );

  // The empty form, then the times the zone refuses.
  const head = await t.page
    .locator(".gd-games-panel .gd-panel-head")
    .boundingBox();
  await t.page.getByRole("button", { name: "Add event" }).click();
  const dialog = t.page.getByRole("dialog", { name: "Add event" });
  await dialog.getByLabel("Title").waitFor();
  await dialog.getByText("The team sees the title and place.").waitFor();
  await noOverflow(t, "event form");
  await shot(t, "event-form-empty");
  await dialog.getByLabel("Title").fill("Skills clinic");
  await dialog.getByLabel("Date", { exact: true }).fill("2027-03-14");
  await dialog.getByLabel("Start").fill("02:30");
  await dialog.getByLabel("End · PT").fill("03:30");
  const submit = dialog.getByRole("button", { name: "Add event" });
  await submit.click();
  await dialog.getByText("That time doesn’t exist on Mar 14.").waitFor();
  await shot(t, "event-form-errors");
  await dialog.getByLabel("Date", { exact: true }).fill("2027-11-07");
  await dialog.getByLabel("Start").fill("01:30");
  await dialog.getByLabel("End · PT").fill("03:30");
  await submit.click();
  await dialog
    .getByText("That time happens twice on Nov 7. Choose another.")
    .waitFor();
  await dialog.getByLabel("Date", { exact: true }).fill("2027-03-20");
  await dialog.getByLabel("Start").fill("19:00");
  await dialog.getByLabel("End · PT").fill("18:00");
  await submit.click();
  await dialog.getByText("The end must be after the start.").waitFor();
  assert.equal(t.posts.length, 0, "a refused time was sent");
  await dialog.getByLabel("End · PT").fill("20:00");
  await dialog.getByLabel("Place").fill("Rink 2");
  const added = await sent(t, () => submit.click());
  assert.deepEqual(
    { ...added, requestId: undefined },
    {
      action: "event-add",
      team: "t1",
      title: "Skills clinic",
      date: "2027-03-20",
      start: "19:00",
      end: "20:00",
      place: "Rink 2",
      requestId: undefined,
    },
  );
  assert.ok(added.requestId, "an add carries its request id");
  await dialog.waitFor({ state: "hidden" });
  await t.page.getByText("Skills clinic").waitFor();
  assert.deepEqual(await titles(t), [
    ...(await titles(t)).filter((x) => x.startsWith("vs ")),
    "Team dinner",
    "Skills clinic",
  ]);
  const after = await t.page
    .locator(".gd-games-panel .gd-panel-head")
    .boundingBox();
  assert.deepEqual(after, head, "the panel head moved when an event was added");
  await noOverflow(t, "event list");
  await shot(t, "event-list");

  // Edit.
  await t.page
    .getByRole("button", { name: "Edit event Skills clinic" })
    .click();
  const edit = t.page.getByRole("dialog", { name: "Edit event" });
  await edit.getByLabel("Title").waitFor();
  assert.equal(await edit.getByLabel("Start").inputValue(), "19:00");
  await shot(t, "event-edit");
  await edit.getByLabel("Title").fill("Skills night");
  const edited = await sent(t, () =>
    edit.getByRole("button", { name: "Save changes" }).click(),
  );
  assert.equal(edited.action, "event-edit");
  assert.equal(edited.expectedVersion, 1);
  assert.equal(edited.title, "Skills night");
  await edit.waitFor({ state: "hidden" });
  await t.page.getByText("Skills night").waitFor();

  // A change from someone else: the form stays, keeps what was typed and goes out on the new version.
  state.conflict = true;
  await t.page.getByRole("button", { name: "Edit event Skills night" }).click();
  await edit.getByLabel("Title").fill("Mine");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await edit
    .getByText("Sam changed this event. Your changes are still here.")
    .waitFor();
  assert.equal(await edit.getByLabel("Title").inputValue(), "Mine");
  const again = await sent(t, () =>
    edit.getByRole("button", { name: "Save changes" }).click(),
  );
  assert.equal(again.expectedVersion, 3);
  assert.equal(again.title, "Mine");
  await edit.waitFor({ state: "hidden" });

  // Cancel says nobody is messaged.
  await t.page.getByRole("button", { name: "Edit event Mine" }).click();
  await edit.getByRole("button", { name: "Cancel event" }).click();
  const confirm = t.page.getByRole("dialog", { name: "Cancel this event?" });
  await confirm.waitFor();
  await confirm.getByText("No one is messaged.", { exact: false }).waitFor();
  await shot(t, "event-cancel");
  const cancelled = await sent(t, () =>
    confirm.getByRole("button", { name: "Cancel event" }).click(),
  );
  assert.equal(cancelled.action, "event-cancel");
  await t.page
    .locator(".gd-event", { hasText: "Mine" })
    .getByText("Cancelled")
    .waitFor();

  // Offline: the change is kept, shown as waiting, and sent when the network is back.
  await t.context.setOffline(true);
  await t.page.getByRole("button", { name: "Add event" }).click();
  const late = t.page.getByRole("dialog", { name: "Add event" });
  await late.getByLabel("Title").fill("Pizza after");
  await late.getByLabel("Date", { exact: true }).fill("2027-03-21");
  await late.getByLabel("Start").fill("20:00");
  await late.getByLabel("End · PT").fill("21:00");
  await late.getByRole("button", { name: "Add event" }).click();
  await late.waitFor({ state: "hidden" });
  const waiting = t.page.locator(".gd-event", { hasText: "Pizza after" });
  await waiting.getByText("To send").waitFor();
  assert.equal(t.posts.filter((p) => p.title === "Pizza after").length, 0);
  await noOverflow(t, "event offline");
  await shot(t, "event-offline");
  const replayed = t.page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname === PATH &&
      request.method() === "POST" &&
      request.postDataJSON().title === "Pizza after",
    { timeout: 15_000 },
  );
  await t.context.setOffline(false);
  await replayed;
  await waiting.getByText("To send").waitFor({ state: "hidden" });

  // A queued edit that meets a change: the form comes back with what was typed.
  await t.context.setOffline(true);
  await t.page.getByRole("button", { name: "Edit event Team dinner" }).click();
  await edit.getByLabel("Title").fill("Queued edit");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await edit.waitFor({ state: "hidden" });
  await t.page
    .locator(".gd-event", { hasText: "Queued edit" })
    .getByText("To send")
    .waitFor();
  state.conflict = true;
  await t.context.setOffline(false);
  await edit
    .getByText("Sam changed this event. Your changes are still here.")
    .waitFor();
  assert.equal(await edit.getByLabel("Title").inputValue(), "Queued edit");
  const resumed = await sent(t, () =>
    edit.getByRole("button", { name: "Save changes" }).click(),
  );
  assert.equal(resumed.expectedVersion, 2, "the draft uses the version shown");
  await edit.waitFor({ state: "hidden" });

  // A queued edit of an event cancelled elsewhere: a message, and no form.
  await t.context.setOffline(true);
  await t.page.getByRole("button", { name: "Edit event Queued edit" }).click();
  await edit.getByLabel("Title").fill("Too late");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await edit.waitFor({ state: "hidden" });
  state.conflict = true;
  state.conflictCancelled = true;
  await t.context.setOffline(false);
  await t.page.getByText("Sam cancelled this event.").first().waitFor();
  assert.equal(
    await t.page.getByRole("dialog").count(),
    0,
    "a sheet opened on a cancelled event",
  );

  // An add sent twice (the first answer lost) is one event.
  state.drop = true;
  await t.page.getByRole("button", { name: "Add event" }).click();
  const twice = t.page.getByRole("dialog", { name: "Add event" });
  await twice.getByLabel("Title").fill("Twice");
  await twice.getByLabel("Date", { exact: true }).fill("2027-04-02");
  await twice.getByLabel("Start").fill("18:00");
  await twice.getByLabel("End · PT").fill("19:00");
  await twice.getByRole("button", { name: "Add event" }).click();
  await twice.waitFor({ state: "hidden" });
  await t.page
    .locator(".gd-event", { hasText: "Twice" })
    .getByText("To send")
    .waitFor({ state: "hidden", timeout: 20_000 });
  const sends = t.posts.filter((p) => p.title === "Twice");
  assert.ok(sends.length >= 2, "the add was not sent again");
  assert.equal(new Set(sends.map((p) => p.requestId)).size, 1);
  assert.equal(
    await t.page.locator(".gd-event", { hasText: "Twice" }).count(),
    1,
  );
  await t.context.close();
}
