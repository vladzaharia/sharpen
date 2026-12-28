import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";

const button = (page, name) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const FINISH = /^Mark \d+ here and finish$/;
const dialog = (page, name) => page.getByRole("dialog", { name });
/** The mark for everybody left stands under the list of players, but at a desk only on the page. */
const confirmAll = async (h, t) => {
  await h.openList(t);
  await button(t.page, FINISH).click();
  const all = dialog(t.page, /here and finish\?$/);
  await button(all, FINISH).click();
};
/** The filters of the list say how many stand under each. */
const filters = async (h, t, ...names) => {
  await h.openList(t);
  for (const name of names) await button(t.page, name).waitFor();
};
/** Nobody stands under it, so it is not offered. */
const noFilter = async (h, t, name) => {
  await h.openList(t);
  await button(t.page, name).waitFor({ state: "detached" });
};
const allClosed = async (p) => {
  await p.keyboard.press("/");
  assert.equal(
    await button(
      p,
      /Find player|More for|here and finish|Choose MVP|Confirm attendance|Mark here/,
    ).count(),
    0,
  );
  assert.equal(await p.getByText(/^Next #/).count(), 0);
  assert.equal(
    await dialog(p, "Find player")
      .or(p.getByRole("region", { name: "Find player" }))
      .count(),
    0,
  );
  // With no roll to search, the key is the frame's "Find anything"; leave it again.
  await p.keyboard.press("Escape");
};

export async function run(h, size) {
  const { open, game, now, url, shot, people } = h;
  for (const tab of ["roll", "after"]) {
    // No global suspended flag can substitute for this game's issues.
    const g = game("g1", {
      // Wrap-up opens with the puck drop.
      ...(tab === "after" && { startsAt: now - 600 }),
      people: people.map((p) => ({ ...p, suspended: p.id === "p1" })),
    });
    const t = await open(size, (s) => (s.games = [g]));
    const p = t.page;
    await p.clock.install({ time: now * 1000 });
    await p.goto(`${url("/g1")}&tab=${tab}`);
    if (tab === "after") await button(p, /^Who played\?/).click();
    const kim = await h.findPlayer(t, "Hollander");
    const clear = t.answered((body) => body.action === "attendance-mark");
    await h.markAs(kim, "Here");
    assert.deepEqual(
      (await clear).request().postDataJSON().checkedSuspensions,
      [],
    );
    await p.getByText("Hollander here", { exact: true }).waitFor();
    await h.findPlayer(t, "Dolo");
    const change = (of) => {
      g.people = g.people.map((person) =>
        person.id === "p2"
          ? {
              ...person,
              name: "Dolo Jr",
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
    const sam = h.layer(t, "Dolo Jr");
    await h.markAs(sam, "Here");
    const warning = dialog(p, "Dolo Jr is suspended");
    await warning.getByText(/Game 1 of 2/i).waitFor();
    change(3);
    await t.advance(11_000);
    await warning.getByText(/Game 1 of 3/i).waitFor();
    await button(warning, "Cancel").click();
    await warning.waitFor({ state: "detached" });
    assert.equal(t.writes.length, 1);
    if (size[0] === "desktop") {
      await h.openList(t);
      assert.equal(await button(p, FINISH).count(), 0);
      assert.deepEqual(t.errors, []);
      await t.context.close();
      continue;
    }
    await confirmAll(h, t);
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
    await h.closeList(t);
    await p.getByText(/^Roll call by Bombay/).waitFor();
    await h.findPlayer(t, "Dolo Jr");
    await h.markAs(sam, "Late");
    await warning.getByText(/Game 1 of 3/i).waitFor();
    const late = t.answered((body) => body.action === "attendance-mark");
    await button(warning, "Mark late").click();
    assert.equal((await late).request().postDataJSON().status, "late");
    await p.getByText("Dolo late").waitFor();
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
  {
    // Recovery without a draft: two waitlisted people are not expected. A mark outside the seats is counted.
    const g = game("g1", {
      // Wrap-up opens with the puck drop.
      startsAt: now - 600,
      roster: null,
      answers: ["p1", "p2", "p3"].map((personId) => ({
        personId,
        status: "in",
      })),
      fallbackLineup: ["p1"],
      attendance: [{ personId: "p4", status: "here", version: 0, by: "Dolo" }],
    });
    const t = await open(size, (s) => (s.games = [g]));
    const p = t.page;
    await p.goto(url("/g1"));
    await filters(h, t, "All 2", "Here 1", "Not marked 1");
    if (size[0] !== "desktop") {
      await button(p, FINISH).click();
      const all = dialog(p, /here and finish\?$/);
      await all.getByText("Hollander").waitFor();
      await button(all, "Cancel").click();
    }
    await h.closeList(t);
    await shot(t, "attendance-recovered");
    await button(p, "Wrap-up").click();
    await button(p, /^Who played\?/).click();
    await filters(h, t, "Not marked 1");
    await button(p, "Here 1").click();
    const rows = p.getByRole("list", { name: "Players" }).getByRole("listitem");
    await rows.getByText("Wu").waitFor();
    assert.equal(await rows.count(), 1);
    assert.equal(t.writes.length, 0);
    await t.context.close();
  }
  {
    const t = await open(
      size,
      (s) =>
        (s.games = [
          game("g1", {
            startsAt: now - 600,
            roster: null,
            answers: [],
            fallbackLineup: [],
          }),
        ]),
    );
    const p = t.page;
    await p.goto(url("/g1"));
    await button(p, "Find player").click();
    await button(p, /Hollander/).click();
    const chosen = h.layer(t, "Hollander");
    await h.markAs(chosen, "Here");
    await p.getByText("Hollander here", { exact: true }).waitFor();
    await filters(h, t, "All 1", "Here 1");
    await h.closeList(t);
    await button(p, "Wrap-up").click();
    await button(p, /^Who played\?/).click();
    await filters(h, t, "Here 1");
    await p
      .getByRole("list", { name: "Players" })
      .getByText("Hollander")
      .waitFor();
    await t.context.close();
  }
  for (const tab of ["roll", "after"]) {
    // A rejected save must never offer to undo an operation the server did not apply.
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const t = await open(size, (s) => {
      if (tab === "after") s.games[0].startsAt = now - 600;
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
    if (tab === "after") await button(p, /^Who played\?/).click();
    const kim = await h.findPlayer(t, "Hollander");
    const result = t.answered((body) => body.action === "attendance-mark");
    await h.markAs(kim, "Here");
    // What goes out says so on its own number, never in a line of its own.
    if (tab === "roll")
      await p
        .locator(".rally-roll__board [data-waits]")
        .first()
        .waitFor({ state: "attached" });
    assert.equal(await button(p, "Undo").count(), 0);
    release();
    assert.equal((await result).status(), 400);
    await p.locator(".toast", { hasText: "Eligibility changed" }).waitFor();
    await noFilter(h, t, /^Here \d/);
    await h.closeList(t);
    assert.equal(await button(p, "Undo").count(), 0);
    assert.equal(
      await p.getByText("Hollander here", { exact: true }).count(),
      0,
    );
    await shot(t, `attendance-${tab}-refused`);
    const refuse = t.server.action;
    t.server.action = null;
    const retry = await h.findPlayer(t, "Hollander");
    await h.markAs(retry, "Here");
    await p.getByText("Hollander here", { exact: true }).waitFor();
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
    await noFilter(h, t, /^Here \d/);
    await h.closeList(t);
    assert.equal(await button(p, "Undo").count(), 0);

    // A refused Undo leaves the acknowledged mark in place without offering a second Undo.
    const late = await h.findPlayer(t, "Hollander");
    await h.markAs(late, "Late");
    await p.getByText("Hollander late").waitFor();
    t.server.action = refuse;
    const refused = t.answered(
      (body) => body.action === "attendance-mark" && body.status === null,
    );
    await button(p, "Undo").click();
    assert.equal((await refused).status(), 400);
    await p.locator(".toast", { hasText: "Eligibility changed" }).waitFor();
    await filters(h, t, "Late 1");
    await h.closeList(t);
    assert.equal(await button(p, "Undo").count(), 0);
    assert.equal(await p.getByText("#24 Hollander · Cleared").count(), 0);
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
  {
    const g = game("g1", { startsAt: now + 18 * 3600 + 60 });
    const t = await open(size, (s) => (s.games = [g]));
    const p = t.page;
    await p.clock.install({ time: (now + 3600) * 1000 });
    await p.goto(`${url("/g1")}&tab=roll`);
    const turn = (tab) => p.goto(`${url("/g1")}&tab=${tab}`);
    const shut = (words) =>
      p.getByText(asSaid(words)).filter({ visible: true }).first().waitFor();
    await shut(/^Opens /);
    await allClosed(p);
    await turn("after");
    await shut(/^Opens /);
    await allClosed(p);
    await turn("roll");
    await shut(/^Opens /);
    await t.advance(65_000);
    await button(p, "Find player").click();
    await h.layer(t, "Find player").waitFor();
    g.status = "cancelled";
    g.startsAt = now + 38 * 60;
    t.server.revision++;
    await t.advance(11_000);
    await shut(/^Cancelled\s*$/);
    await allClosed(p);
    assert.equal(await p.getByText(/^In \d+ min$/).count(), 0);
    await turn("after");
    await shut(/^Cancelled\s*$/);
    await allClosed(p);
    assert.equal(t.writes.length, 0);
    await t.context.close();
  }
  for (const award of [false, true]) {
    const g = game("g1", {
      startsAt: now - 3 * 3600,
      status: "final",
      rollCall: { at: now, by: "Dolo" },
      result: {
        goalsFor: 3,
        goalsAgainst: 2,
        decidedIn: "REG",
        result: "W",
        source: null,
        words: "3–2",
        unofficial: false,
      },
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
    if (!award) {
      await button(p, /^MVP/).click();
      // Everybody was a no-show: there is nobody to pick, and the night still ends.
      await p.getByText("Mark who played, then pick").waitFor();
      assert.equal(await button(p, "Save MVP").count(), 0);
      await shot(t, "attendance-no-mvp");
      await button(p, "No MVP").click();
    }
    await next.waitFor();
    assert.equal(
      await p.getByText("Hollander is MVP", { exact: true }).count(),
      award ? 1 : 0,
    );
    await p.getByText(award ? "6 of 6 played" : "0 of 6 played").waitFor();
    assert.equal(await button(p, "Save MVP").count(), 0);
    await next.click();
    // The next game opens on its own step, whose crest names the other side.
    await p.getByRole("link", { name: "Change game, Fog Hawks" }).waitFor();
    const where = new URL(p.url());
    assert.equal(where.pathname, "/apps/gameday/g2");
    assert.equal(where.searchParams.get("team"), "t1");
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
}
