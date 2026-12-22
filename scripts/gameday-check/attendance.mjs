import assert from "node:assert/strict";

const button = (page, name) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const dialog = (page, name) => page.getByRole("dialog", { name });
const sheet = async (t, tab, name) => {
  if (tab === "roll") await button(t.page, `More for ${name}`).click();
  else
    await t.page.locator("button.player-row-label", { hasText: name }).click();
  return dialog(t.page, name);
};
const confirmAll = async (t, tab) => {
  if (tab === "roll") await button(t.page, "Options").click();
  await button(t.page, "All showed").click();
  const all = dialog(t.page, "All showed");
  await button(all, "All showed").click();
};
const allClosed = async (p) => {
  await p.keyboard.press("/");
  assert.equal(
    await button(
      p,
      /Find player|More for|All showed|Choose MVP|Confirm attendance|Mark here/,
    ).count(),
    0,
  );
  assert.equal(await p.getByText(/^Next #/).count(), 0);
  assert.equal(await dialog(p, "Find player").count(), 0);
  // With no roll to search, the key is the frame's "Find anything"; leave it again.
  await p.keyboard.press("Escape");
};

export async function run(h, size) {
  const { open, game, now, url, step, shot, people } = h;
  for (const tab of ["roll", "after"]) {
    // No global suspended flag can substitute for this game's issues.
    const g = game("g1", {
      people: people.map((p) => ({ ...p, suspended: p.id === "p1" })),
    });
    const t = await open(size, (s) => (s.games = [g]));
    const p = t.page;
    await p.clock.install({ time: now * 1000 });
    await p.goto(`${url("/g1")}&tab=${tab}`);
    const kim = await sheet(t, tab, "Kim Lee");
    const clear = t.answered((body) => body.action === "attendance-mark");
    await button(kim, "Here").click();
    assert.deepEqual(
      (await clear).request().postDataJSON().checkedSuspensions,
      [],
    );
    await p.getByText("#19 Kim Lee · Here").waitFor();
    await sheet(t, tab, "Sam Ortiz");
    const change = (of) => {
      g.people = g.people.map((person) =>
        person.id === "p2"
          ? {
              ...person,
              name: "Sam Ortiz Jr",
              issues: [
                { personId: "p2", kind: "suspended", hard: true, game: 1, of },
              ],
            }
          : person,
      );
      t.server.revision++;
    };
    change(2);
    await t.advance(11_000);
    const sam = dialog(p, "Sam Ortiz Jr");
    await button(sam, "Here").click();
    const warning = dialog(p, "Sam Ortiz Jr is suspended");
    await warning.getByText(/Game 1 of 2/i).waitFor();
    change(3);
    await t.advance(11_000);
    await warning.getByText(/Game 1 of 3/i).waitFor();
    await button(warning, "Cancel").click();
    await warning.waitFor({ state: "detached" });
    assert.equal(t.writes.length, 1);
    await confirmAll(t, tab);
    await warning.getByText(/Game 1 of 3/i).waitFor();
    await shot(t, `attendance-${tab}-warning`);
    assert.equal(t.writes.length, 1);
    const sent = t.answered((body) => body.action === "attendance-all-showed");
    await button(warning, "Mark here").click();
    const ack = await sent;
    assert.equal(ack.status(), 200);
    assert.deepEqual(ack.request().postDataJSON().checkedSuspensions, [
      { personId: "p2", game: 1, of: 3 },
    ]);
    if (tab === "roll") await button(p, "Close").first().click();
    await p.getByText(/^Confirmed by Vlad/).waitFor();
    await sheet(t, tab, "Sam Ortiz Jr");
    await button(sam, "Late").click();
    await warning.getByText(/Game 1 of 3/i).waitFor();
    const late = t.answered((body) => body.action === "attendance-mark");
    await button(warning, "Mark late").click();
    assert.equal((await late).request().postDataJSON().status, "late");
    await p.getByText("#7 Sam Ortiz Jr · Late").waitFor();
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
  {
    // Recovery without a draft: two waitlisted people are not expected. A mark outside the seats is counted.
    const g = game("g1", {
      roster: null,
      answers: ["p1", "p2", "p3"].map((personId) => ({
        personId,
        status: "in",
      })),
      fallbackLineup: ["p1"],
      attendance: [{ personId: "p4", status: "here", version: 0, by: "Sam" }],
    });
    const t = await open(size, (s) => (s.games = [g]));
    const p = t.page;
    await p.goto(url("/g1"));
    await button(p, "All 2").waitFor();
    await button(p, "Here 1").waitFor();
    await button(p, "Not marked 1").waitFor();
    await button(p, "Options").click();
    await button(p, "All showed").click();
    const all = dialog(p, "All showed");
    await all.getByText("Mark 1 player here and confirm.").waitFor();
    await button(all, "Cancel").click();
    await button(p, "Close").first().click();
    await shot(t, "attendance-recovered");
    await step(t, "after").click();
    await button(p, "Not marked 1").waitFor();
    await button(p, "Here 1").click();
    await p.locator(".player-row").getByText("Alex Wu").waitFor();
    assert.equal(await p.locator(".player-row").count(), 1);
    assert.equal(t.writes.length, 0);
    await t.context.close();
  }
  {
    const t = await open(
      size,
      (s) =>
        (s.games = [
          game("g1", { roster: null, answers: [], fallbackLineup: [] }),
        ]),
    );
    const p = t.page;
    await p.goto(url("/g1"));
    await button(p, "Find player").click();
    await p.getByLabel("Name or number").fill("#19");
    await button(p, /Kim Lee/).click();
    const chosen = dialog(p, "Kim Lee");
    await button(chosen, "Here").click();
    await p.getByText("#19 Kim Lee · Here").waitFor();
    await button(p, "All 1").waitFor();
    await button(p, "Here 1").waitFor();
    await step(t, "after").click();
    await button(p, "Here 1").waitFor();
    await p.locator(".player-row").getByText("Kim Lee").waitFor();
    await t.context.close();
  }
  for (const tab of ["roll", "after"]) {
    // A rejected save must never offer to undo an operation the server did not apply.
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const t = await open(size, (s) => {
      s.action = async (route, payload) => {
        if (payload.action !== "attendance-mark") return;
        await gate;
        return route.fulfill({
          status: 400,
          json: {
            error: "Eligibility changed. Check attendance again.",
            code: "bad-input",
          },
        });
      };
    });
    const p = t.page;
    await p.goto(`${url("/g1")}&tab=${tab}`);
    const kim = await sheet(t, tab, "Kim Lee");
    const result = t.answered((body) => body.action === "attendance-mark");
    await button(kim, "Here").click();
    await p.getByText("Saving…").waitFor();
    assert.equal(await button(p, "Undo").count(), 0);
    release();
    assert.equal((await result).status(), 400);
    await p.locator(".toast", { hasText: "Eligibility changed" }).waitFor();
    await button(p, "Here 0").waitFor();
    assert.equal(await button(p, "Undo").count(), 0);
    assert.equal(await p.getByText("#19 Kim Lee · Here").count(), 0);
    await shot(t, `attendance-${tab}-refused`);
    const refuse = t.server.action;
    t.server.action = null;
    const retry = await sheet(t, tab, "Kim Lee");
    await button(retry, "Here").click();
    await p.getByText("#19 Kim Lee · Here").waitFor();
    await p
      .locator(".toast", { hasText: "Eligibility changed" })
      .waitFor({ state: "detached" });
    const undo = t.answered(
      (body) => body.action === "attendance-mark" && body.status === null,
    );
    await button(p, "Undo").click();
    const undone = await undo;
    assert.equal(undone.request().postDataJSON().expectedVersion, 0);
    assert.equal((await undone.json()).saved, true);
    await button(p, "Here 0").waitFor();
    assert.equal(await button(p, "Undo").count(), 0);

    // A refused Undo leaves the acknowledged mark in place without offering a second Undo.
    const late = await sheet(t, tab, "Kim Lee");
    await button(late, "Late").click();
    await p.getByText("#19 Kim Lee · Late").waitFor();
    t.server.action = refuse;
    const refused = t.answered(
      (body) => body.action === "attendance-mark" && body.status === null,
    );
    await button(p, "Undo").click();
    assert.equal((await refused).status(), 400);
    await p.locator(".toast", { hasText: "Eligibility changed" }).waitFor();
    await button(p, "Late 1").waitFor();
    assert.equal(await button(p, "Undo").count(), 0);
    assert.equal(await p.getByText("#19 Kim Lee · Cleared").count(), 0);
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
  {
    const g = game("g1", { startsAt: now + 18 * 3600 + 60 });
    const t = await open(size, (s) => (s.games = [g]));
    const p = t.page;
    await p.clock.install({ time: (now + 3600) * 1000 });
    await p.goto(`${url("/g1")}&tab=roll`);
    await p.getByText(/^Roll call opens/).waitFor();
    await allClosed(p);
    await step(t, "after").click();
    await p.getByText(/^Roll call opens/).waitFor();
    await allClosed(p);
    await step(t, "roll").click();
    await t.advance(65_000);
    await button(p, "Find player").click();
    await dialog(p, "Find player").waitFor();
    g.status = "cancelled";
    g.startsAt = now + 38 * 60;
    t.server.revision++;
    await t.advance(11_000);
    await p.getByText("Cancelled.").waitFor();
    await allClosed(p);
    assert.equal(
      await p
        .locator(".game-hero")
        .getByText(/^In \d+ min$/)
        .count(),
      0,
    );
    await step(t, "after").click();
    await p.getByText("Cancelled.").waitFor();
    await allClosed(p);
    assert.equal(t.writes.length, 0);
    await t.context.close();
  }
  for (const award of [false, true]) {
    const g = game("g1", {
      startsAt: now - 3 * 3600,
      rollCall: { at: now, by: "Sam" },
      mvpCandidates: award ? ["p1"] : [],
      mvp: award ? { personId: "p1", version: 1 } : null,
      attendance: people.slice(0, 6).map((person) => ({
        personId: person.id,
        status: award ? "here" : "no_show",
        version: 0,
      })),
    });
    const t = await open(
      size,
      (s) =>
        (s.games = [
          g,
          game("g2", { startsAt: now + (award ? 3 * 86400 : 2 * 3600) }),
          game("g3", { startsAt: now + 4 * 86400 }),
        ]),
    );
    const p = t.page;
    await p.goto(`${url("/g1")}&tab=after`);
    const next = p.getByRole("link", { name: "Next game" });
    await next.waitFor();
    await p
      .getByText(award ? /Confirmed by Sam · MVP Kim Lee/ : /No eligible MVP/)
      .waitFor();
    assert.equal(await button(p, "Choose MVP").count(), 0);
    assert.equal(await p.getByText("Done", { exact: true }).count(), 0);
    if (!award) await shot(t, "attendance-no-mvp");
    await next.click();
    await p.getByRole("heading", { name: /Blue Team vs Hawks/ }).waitFor();
    const where = new URL(p.url());
    assert.equal(where.pathname, "/apps/gameday/g2");
    assert.equal(where.searchParams.get("team"), "t1");
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
}
