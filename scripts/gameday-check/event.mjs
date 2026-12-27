import assert from "node:assert/strict";
import { Temporal } from "@js-temporal/polyfill";
import { asSaid } from "../said.mjs";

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
  // A field names the event's zone only to someone outside it: the viewer is pinned outside PT.
  const away = { timezoneId: "UTC" };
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
  const list = (t) => t.page.getByRole("list", { name: "Games", exact: true });
  const row = (t, text) =>
    list(t).getByRole("listitem").filter({ hasText: text });
  // The team's games and events: beside the page, or behind Details below the desktop width.
  const games = async (t) => {
    if (size[0] !== "desktop")
      await t.page.getByRole("button", { name: "Details" }).click();
    await list(t).waitFor();
  };
  const addEvent = async (t) => {
    await t.page.getByRole("button", { name: "More games actions" }).click();
    await t.page.getByRole("menuitem", { name: "Add event" }).click();
  };
  const titles = (t) => list(t).locator(".list-row__name").allTextContents();
  // A row opens the event on the events page, where it is edited; the address brings the list back.
  const editEvent = async (t, name, offline = false) => {
    await row(t, name).locator(".list-row__open").click();
    const edit = t.page.getByRole("button", { name: "Edit event" });
    await edit.waitFor();
    if (offline) await t.context.setOffline(true);
    await edit.click();
  };
  const back = async (t) => {
    const details = t.page.getByRole("button", { name: "Details" });
    // A confirmation leaves a step of its own, so one step back may not be enough.
    for (
      let left = 3;
      left && new URL(t.page.url()).pathname.includes("/events");
      left--
    ) {
      await t.page.goBack();
      await t.page.waitForTimeout(300);
    }
    await list(t).or(details).first().waitFor();
    if (!(await list(t).isVisible())) await games(t);
  };
  // A task stands beside the page at the desktop width and on a sheet below it.
  const task = (t, name) =>
    t.page
      .getByRole("dialog", { name })
      .or(t.page.getByRole("region", { name }));

  // A player is not offered the form.
  {
    const t = await open(
      size,
      (s) => {
        s.teams = [];
      },
      away,
    );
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
  const t = await open(
    size,
    (s) => {
      s.now = now;
      s.games = [
        game("g2", { startsAt: now + 2 * 86400 }),
        game("g3", { startsAt: now + 5 * 86400 }),
      ];
    },
    away,
  );
  await t.page.clock.install({ time: now * 1000 });
  await serve(t, state);
  await t.page.goto(url());
  await games(t);
  await row(t, "Team dinner")
    .getByText(/, Luigi's$/)
    .waitFor();

  // The empty form, then the times the zone refuses.
  // By its place: on a sheet headed "Games" the list does not say it again.
  const header = t.page.locator(".rally-day__own > .ui-group__head");
  // Below the desktop the list stands in a sheet, which grows upward with a row: the head is
  // measured inside it.
  const placed = async () => {
    const sheet = t.page.getByRole("dialog", {
      name: /^(Tonight|Today|Games)/,
    });
    const frame = (await sheet.count())
      ? await sheet.boundingBox()
      : { x: 0, y: 0 };
    const box = await header.boundingBox();
    return { ...box, x: box.x - frame.x, y: box.y - frame.y };
  };
  const head = await placed();
  await addEvent(t);
  const dialog = task(t, "Add event");
  await dialog.getByLabel("Title").waitFor();
  await dialog
    .getByText(asSaid("The team sees the title and place."))
    .waitFor();
  await noOverflow(t, "event form");
  await shot(t, "event-form-empty");
  await dialog.getByLabel("Title").fill("Skills clinic");
  await dialog.getByLabel("Date", { exact: true }).fill("2027-03-14");
  await dialog.getByLabel("Start", { exact: true }).fill("02:30");
  await dialog.getByLabel("End", { exact: true }).fill("03:30");
  const submit = dialog.getByRole("button", { name: "Add event" });
  await submit.click();
  await dialog.getByText(/That time doesn’t exist on .*Mar 14/).waitFor();
  await shot(t, "event-form-errors");
  await dialog.getByLabel("Date", { exact: true }).fill("2027-11-07");
  await dialog.getByLabel("Start", { exact: true }).fill("01:30");
  await dialog.getByLabel("End", { exact: true }).fill("03:30");
  await submit.click();
  await dialog
    .getByText(/That time happens twice on .*Nov 7.*Choose another/)
    .waitFor();
  await dialog.getByLabel("Date", { exact: true }).fill("2027-03-20");
  await dialog.getByLabel("Start", { exact: true }).fill("19:00");
  await dialog.getByLabel("End", { exact: true }).fill("18:00");
  await submit.click();
  await dialog.getByText(asSaid("The end must be after the start.")).waitFor();
  assert.equal(t.posts.length, 0, "a refused time was sent");
  await dialog.getByLabel("End", { exact: true }).fill("20:00");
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
  const after = await placed();
  assert.deepEqual(after, head, "the panel head moved when an event was added");
  await noOverflow(t, "event list");
  await shot(t, "event-list");

  // Edit.
  await editEvent(t, "Skills clinic");
  const edit = task(t, "Edit event");
  await edit.getByLabel("Title").waitFor();
  assert.equal(
    await edit.getByLabel("Start", { exact: true }).inputValue(),
    "19:00",
  );
  await shot(t, "event-edit");
  await edit.getByLabel("Title").fill("Skills night");
  const edited = await sent(t, () =>
    edit.getByRole("button", { name: "Save", exact: true }).click(),
  );
  assert.equal(edited.action, "event-edit");
  assert.equal(edited.expectedVersion, 1);
  assert.equal(edited.title, "Skills night");
  await edit.waitFor({ state: "hidden" });
  await t.page.getByText("Skills night").first().waitFor();
  await back(t);

  // A change from someone else: the form stays, keeps what was typed and goes out on the new version.
  state.conflict = true;
  await editEvent(t, "Skills night");
  await edit.getByLabel("Title").fill("Mine");
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  await edit
    .getByText(asSaid("Sam changed this. Save to keep yours."))
    .waitFor();
  assert.equal(await edit.getByLabel("Title").inputValue(), "Mine");
  const again = await sent(t, () =>
    edit.getByRole("button", { name: "Save", exact: true }).click(),
  );
  assert.equal(again.expectedVersion, 3);
  assert.equal(again.title, "Mine");
  await edit.waitFor({ state: "hidden" });
  await back(t);

  // Cancel says nobody is messaged.
  await editEvent(t, "Mine");
  await edit.getByRole("button", { name: "Cancel event" }).click();
  const confirm = t.page.getByRole("dialog", { name: "Cancel Mine?" });
  await confirm.waitFor();
  await confirm
    .getByText(asSaid("No one is messaged."), { exact: false })
    .waitFor();
  await shot(t, "event-cancel");
  const cancelled = await sent(t, () =>
    confirm.getByRole("button", { name: "Cancel event" }).click(),
  );
  assert.equal(cancelled.action, "event-cancel");
  await back(t);
  await row(t, "Mine").getByText("Cancelled").waitFor();

  // Offline: the change is kept, shown as waiting, and sent when the network is back.
  await t.context.setOffline(true);
  await addEvent(t);
  const late = task(t, "Add event");
  await late.getByLabel("Title").fill("Pizza after");
  await late.getByLabel("Date", { exact: true }).fill("2027-03-21");
  await late.getByLabel("Start", { exact: true }).fill("20:00");
  await late.getByLabel("End", { exact: true }).fill("21:00");
  await late.getByRole("button", { name: "Add event" }).click();
  await late.waitFor({ state: "hidden" });
  const waiting = row(t, "Pizza after");
  await waiting.getByText("Sending").waitFor();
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
  await waiting.getByText("Sending").waitFor({ state: "hidden" });

  // A queued edit that meets a change: the form comes back with what was typed.
  await editEvent(t, "Team dinner", true);
  await edit.getByLabel("Title").fill("Queued edit");
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  await edit.waitFor({ state: "hidden" });
  await back(t);
  await row(t, "Queued edit").getByText("Sending").waitFor();
  state.conflict = true;
  await t.context.setOffline(false);
  await edit
    .getByText(asSaid("Sam changed this. Save to keep yours."))
    .waitFor();
  assert.equal(await edit.getByLabel("Title").inputValue(), "Queued edit");
  const resumed = await sent(t, () =>
    edit.getByRole("button", { name: "Save", exact: true }).click(),
  );
  assert.equal(resumed.expectedVersion, 2, "the draft uses the version shown");
  await edit.waitFor({ state: "hidden" });

  // A queued edit of an event cancelled elsewhere: a message, and no form.
  await editEvent(t, "Queued edit", true);
  await edit.getByLabel("Title").fill("Too late");
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  await edit.waitFor({ state: "hidden" });
  state.conflict = true;
  state.conflictCancelled = true;
  await t.context.setOffline(false);
  await t.page.getByText(asSaid("Sam cancelled this event.")).first().waitFor();
  assert.equal(
    await edit.or(t.page.getByLabel("Title")).count(),
    0,
    "a sheet opened on a cancelled event",
  );

  // An add sent twice (the first answer lost) is one event.
  state.drop = true;
  await back(t);
  await addEvent(t);
  const twice = task(t, "Add event");
  await twice.getByLabel("Title").fill("Twice");
  await twice.getByLabel("Date", { exact: true }).fill("2027-04-02");
  await twice.getByLabel("Start", { exact: true }).fill("18:00");
  await twice.getByLabel("End", { exact: true }).fill("19:00");
  await twice.getByRole("button", { name: "Add event" }).click();
  await twice.waitFor({ state: "hidden" });
  await row(t, "Twice")
    .getByText("Sending")
    .waitFor({ state: "hidden", timeout: 20_000 });
  const sends = t.posts.filter((p) => p.title === "Twice");
  assert.ok(sends.length >= 2, "the add was not sent again");
  assert.equal(new Set(sends.map((p) => p.requestId)).size, 1);
  assert.equal(await row(t, "Twice").count(), 1);
  await t.context.close();

  // The team's events page: what was added is the one shown, with the keys on its name.
  {
    const page = await open(
      size,
      (s) => {
        s.now = now;
      },
      away,
    );
    const p = page.page;
    await p.clock.install({ time: now * 1000 });
    await serve(page, {
      events: [
        seed(
          "e1",
          "Team dinner",
          "2026-12-20T18:00:00-08:00",
          "2026-12-20T20:00:00-08:00",
        ),
      ]
        .map((event) => ({
          ...event,
          answers: [],
          counts: { in: 0, maybe: 0, out: 0 },
        }))
        .concat({
          ...seed(
            "e2",
            "Skate swap",
            "2026-12-30T18:00:00-08:00",
            "2026-12-30T20:00:00-08:00",
          ),
          answers: [
            { personId: "p1", name: "Alex", numeral: "88", answer: "in" },
          ],
          counts: { in: 1, maybe: 0, out: 0 },
        }),
    });
    await p.route(`${h.origin}/api/gameday/players**`, (route) =>
      route.fulfill({
        json: {
          count: 1,
          groups: [
            { players: [{ personId: "p1", name: "Alex", number: "88" }] },
          ],
          csrf: "csrf",
          guildId: h.guildId,
          viewer: page.server.viewer,
        },
      }),
    );
    await p.goto(url("/team/events"));
    // Nobody has answered: the band says it, and the side names who has not.
    await p.getByRole("heading", { name: /^No reply/ }).waitFor();
    assert.equal(await p.getByText("No replies yet").count(), 1);
    await p.getByRole("button", { name: "Add event" }).first().click();
    const form = task(page, "Add event");
    await form.getByLabel("Title").fill("Film night");
    await form.getByLabel("Date", { exact: true }).fill("2026-12-28");
    await form.getByLabel("Start", { exact: true }).fill("19:00");
    await form.getByLabel("End", { exact: true }).fill("21:00");
    await form.getByRole("button", { name: "Add event" }).click();
    await form.waitFor({ state: "hidden" });
    await p.waitForFunction(
      () => {
        const at = document.activeElement;
        return (
          at?.matches(".rally-events-page__band h2") &&
          /film\s*night/i.test(at.textContent)
        );
      },
      undefined,
      { timeout: 5000 },
    );
    await noOverflow(page, "added event");
    await shot(page, "event-added");
    // What was just saved is said over the Replies sheet, not under it: its clock is held.
    const receipt = p.locator(".toast");
    await receipt.waitFor();
    await p.clock.pauseAt((await p.evaluate(() => Date.now())) + 200);
    // A press would send the toast away, so these two are not the reader's own.
    await p
      .getByRole("button", { name: /Skate swap/ })
      .first()
      .dispatchEvent("click");
    await p.getByRole("button", { name: "1 in" }).dispatchEvent("click");
    await task(page, "Replies").waitFor();
    await p.clock.runFor(1000);
    await shot(page, "event-replies-toast");
    assert.ok(
      await receipt.getByText(asSaid("Event added.")).evaluate((words) => {
        const box = words.getBoundingClientRect();
        return words.contains(
          document.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2,
          ),
        );
      }),
      "the toast is under the Replies sheet",
    );
    await page.context.close();
  }

  // An added event that no read holds is opened once: another one opened after it stays.
  if (size[0] === "desktop") {
    const page = await open(
      size,
      (s) => {
        s.now = now;
      },
      away,
    );
    const p = page.page;
    await p.clock.install({ time: now * 1000 });
    const coming = [
      ["e1", "Team dinner", "2026-12-20"],
      ["e2", "Skate night", "2026-12-22"],
    ].map(([id, title, day]) => ({
      ...seed(id, title, `${day}T18:00:00-08:00`, `${day}T20:00:00-08:00`),
      answers: [],
      counts: { in: 0, maybe: 0, out: 0 },
    }));
    await serve(page, { events: [...coming] });
    await p.route(`${h.origin}${PATH}**`, (route) =>
      route.request().method() === "GET"
        ? route.fulfill({
            json: {
              events: coming,
              mayManage: true,
              timeZone: "America/Los_Angeles",
              csrf: "csrf",
              guildId: h.guildId,
              viewer: page.server.viewer,
            },
          })
        : route.fallback(),
    );
    await p.route(`${h.origin}/api/gameday/players**`, (route) =>
      route.fulfill({
        json: {
          count: 0,
          groups: [],
          csrf: "csrf",
          guildId: h.guildId,
          viewer: page.server.viewer,
        },
      }),
    );
    await p.goto(url("/team/events"));
    await p.getByRole("button", { name: "Add event" }).first().click();
    const form = task(page, "Add event");
    await form.getByLabel("Title").fill("Old night");
    await form.getByLabel("Date", { exact: true }).fill("2026-12-28");
    await form.getByLabel("Start", { exact: true }).fill("19:00");
    await form.getByLabel("End", { exact: true }).fill("21:00");
    await form.getByRole("button", { name: "Add event" }).click();
    await form.waitFor({ state: "hidden" });
    // The add opens what it added; only a choice made after that is the reader's last.
    await p.waitForURL(/[?&]event=/);
    await p.getByText("Skate night").last().click();
    const band = p.locator(".rally-events-page__band h2");
    await band.filter({ hasText: /skate\s*night/i }).waitFor({ timeout: 5000 });
    // The jump back took one frame after the choice.
    await p.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          ),
        ),
    );
    await p.clock.runFor(500);
    assert.match(await band.textContent(), /skate\s*night/i);
    await page.context.close();
  }

  // A read that failed is not an event that is gone.
  {
    const page = await open(
      size,
      (s) => {
        s.now = now;
      },
      away,
    );
    const p = page.page;
    await p.clock.install({ time: now * 1000 });
    await serve(page, {
      events: [
        seed(
          "e1",
          "Team dinner",
          "2026-12-20T18:00:00-08:00",
          "2026-12-20T20:00:00-08:00",
        ),
      ],
    });
    let failed = 0;
    await p.route(`${origin}${PATH}?*`, (route) => {
      const from = Number(
        new URL(route.request().url()).searchParams.get("from"),
      );
      if (from > now - 2 * 86400) return route.fallback();
      failed++;
      return route.fulfill({ status: 500, json: { error: "No." } });
    });
    await p.goto(`${url("/team/events")}&event=lately`);
    await p.getByText("Couldn’t load events").first().waitFor();
    assert.ok(failed > 0, "the past read was not refused");
    assert.equal(await p.getByText("Event not found").count(), 0);
    await shot(page, "event-read-failed");
    await page.context.close();
  }
}
