import assert from "node:assert/strict";
import { assertReadable, assertToastClear } from "../browser-media.mjs";

/** Roll call: marking, All showed, offline, held saves and conflicts. */
export async function run(h, size) {
  const { open, shot, noOverflow, samMarkedKim, url, now, game } = h;
  // Marking, All showed.
  {
    const t = await open(size);
    await t.page.goto(url("/g1"));
    const kim = t.page.locator(".player-row-label", { hasText: "Kim Lee" });
    await kim.waitFor();
    await t.page.getByText("Running late").waitFor();
    await assertReadable(
      t.page,
      ".jersey-number > [aria-hidden]",
      "jersey number",
    );
    // The rink test: every mark is a named button of at least 44 px.
    for (const name of [
      "Mark Kim Lee here",
      "Mark Jo Park late",
      "Mark Dana Cruz here",
    ]) {
      const box = await t.page.getByRole("button", { name }).boundingBox();
      assert.ok(box && box.height >= 44, `${name} is ${box?.height}px tall`);
    }
    const more = await t.page
      .getByRole("button", { name: "More for Kim Lee" })
      .boundingBox();
    assert.ok(more && more.width >= 44 && more.height >= 44);
    await t.page.getByText(/^Next #/).waitFor();
    assert.equal(
      await t.page.locator(".player-panel").count(),
      1,
      "one panel for the list",
    );
    assert.equal(await t.page.locator(".chip").count(), 0);
    await shot(t, "rollcall");
    const first = await t.written(() => kim.click());
    assert.deepEqual(
      {
        action: first.action,
        status: first.status,
        expectedVersion: first.expectedVersion,
        personId: first.personId,
      },
      {
        action: "attendance-mark",
        status: "here",
        expectedVersion: null,
        personId: "p1",
      },
    );
    assert.match(first.opId, /^[0-9a-f-]{36}$/);
    // A double tap is one mark, not a mark and a clear: the second tap lands at once.
    await kim.dispatchEvent("click");
    await t.page.getByText("#19 Kim Lee · Here").waitFor();
    await t.page.getByText(/^Next #/).waitFor();
    assert.equal(await kim.getAttribute("aria-pressed"), "true");
    await kim.and(t.page.locator("[aria-pressed=true]")).waitFor();
    // A running-late player is marked Late with one tap.
    const jo = await t.written(() =>
      t.page.locator(".player-row-label", { hasText: "Jo Park" }).click(),
    );
    assert.equal(jo.status, "late");
    await t.page.locator(".badge", { hasText: "Late" }).waitFor();
    // More: No-show, then Clear.
    await t.page.getByRole("button", { name: "More for Sam Ortiz" }).click();
    const noShow = await t.written(() =>
      t.page.getByRole("button", { name: "No-show" }).click(),
    );
    assert.equal(noShow.status, "no_show");
    const badge = t.page.locator(".badge", { hasText: "No-show" });
    await badge.waitFor();
    assert.match(await badge.getAttribute("class"), /badge--neutral/);
    const undo = await t.written(() =>
      t.page.getByRole("button", { name: "Undo" }).click(),
    );
    assert.equal(undo.status, null);
    assert.equal(undo.expectedVersion, 0);
    await shot(t, "rollcall-marked");
    // Filters keep Not marked to those who are not marked.
    await t.page.getByRole("button", { name: /^Not marked/ }).click();
    assert.equal(
      await t.page
        .locator(".player-row")
        .filter({ hasText: "Kim Lee" })
        .count(),
      0,
    );
    await t.page.getByRole("button", { name: /^All 6/ }).click();
    // An Out player who shows up is asked first.
    await t.page.locator("summary", { hasText: "Out" }).click();
    await t.page.getByRole("button", { name: "Mark Max Hill here" }).click();
    const anyway = t.page.getByRole("dialog", { name: "Here anyway?" });
    await anyway.waitFor();
    await shot(t, "rollcall-anyway");
    await anyway.getByRole("button", { name: "Cancel" }).click();
    await anyway.waitFor({ state: "detached" });
    const max = await t.written(async () => {
      await t.page.getByRole("button", { name: "Mark Max Hill here" }).click();
      await t.page
        .getByRole("dialog", { name: "Here anyway?" })
        .getByRole("button", { name: "Mark here" })
        .click();
    });
    assert.equal(max.personId, "p7");
    assert.equal(max.status, "here");
    await t.page.getByRole("button", { name: "Options" }).click();
    await t.page
      .getByRole("button", { name: "All showed", exact: true })
      .click();
    const all = await t.written(() =>
      t.page
        .getByRole("dialog", { name: "All showed" })
        .getByRole("button", { name: "All showed" })
        .click(),
    );
    assert.equal(all.action, "attendance-all-showed");
    await t.page.getByText("Confirmed by Vlad").waitFor();
    await noOverflow(t, "rollcall");
    await shot(t, "rollcall-confirmed");
    await t.context.close();
  }

  // After the start the dock offers no-show for those still missing.
  {
    const t = await open(
      size,
      (s) => (s.games = [game("g1", { startsAt: now - 600 })]),
    );
    await t.page.goto(url("/g1"));
    await t.page.getByRole("button", { name: /Mark 6 no-shows/ }).click();
    await shot(t, "rollcall-noshow-confirm");
    const sent = await t.written(() =>
      t.page.getByRole("button", { name: "Confirm no-show" }).click(),
    );
    assert.equal(sent.status, "no_show");
    await t.page.getByText("Confirmed by Vlad").waitFor();
    await t.context.close();
  }

  // Offline, then back online: the marks are saved in order.
  {
    const t = await open(size);
    await t.page.goto(url("/g1"));
    await t.page.locator(".player-row-label", { hasText: "Kim Lee" }).waitFor();
    await t.context.setOffline(true);
    await t.page.locator(".player-row-label", { hasText: "Kim Lee" }).click();
    await t.page.locator(".player-row-label", { hasText: "Sam Ortiz" }).click();
    await t.page.getByText("Offline · 2 not saved").waitFor();
    // A mark that is not saved yet is drawn differently from a saved one.
    assert.equal(await t.page.locator(".player-row.is-queued").count(), 2);
    assert.equal(
      await t.page
        .locator(".player-row.is-queued .roll-mark")
        .first()
        .evaluate((node) => getComputedStyle(node).borderStyle),
      "dashed",
    );
    await shot(t, "rollcall-offline");
    const before = t.writes.length;
    await t.context.setOffline(false);
    await t.page.getByText("2 changes saved.").waitFor();
    await assertToastClear(t.page, `offline ${size[0]}`);
    const seen = t.writes.slice(before);
    assert.deepEqual(
      seen.map((p) => p.personId),
      ["p1", "p2"],
    );
    assert.equal(new Set(seen.map((p) => p.opId)).size, 2);
    await t.page.getByText("Offline").waitFor({ state: "detached" });
    assert.equal(await t.page.locator(".player-row.is-queued").count(), 0);
    await t.context.close();
  }

  // A failed save survives a reload and is sent with the same id.
  {
    let fail = true;
    const ids = [];
    const t = await open(size, (s) => {
      s.action = (route, payload) => {
        ids.push(payload.opId);
        if (fail)
          return route.fulfill({
            status: 503,
            json: { error: "Unavailable." },
          });
      };
    });
    await t.page.goto(url("/g1"));
    // The sender only sends a mark once it is stored.
    await t.written(() =>
      t.page.locator(".player-row-label", { hasText: "Kim Lee" }).click(),
    );
    await t.page.getByText("Saving…").waitFor();
    await t.page.reload();
    await t.page.getByText("Saving…").waitFor();
    fail = false;
    await t.page.evaluate(() => window.dispatchEvent(new Event("online")));
    await t.page.getByText("Saving…").waitFor({ state: "detached" });
    assert.ok(ids.length >= 2);
    assert.equal(new Set(ids).size, 1, "a retry keeps its opId");
    await t.context.close();
  }

  // A refused save is held: the row says so, and Discard asks first.
  {
    const t = await open(size, (s) => {
      s.action = (route) =>
        route.fulfill({
          status: 403,
          json: { error: "Not allowed.", code: "not-captain" },
        });
    });
    await t.page.goto(url("/g1"));
    await t.page.locator(".gd-crest").first().waitFor();
    await t.page.locator(".player-row-label", { hasText: "Kim Lee" }).click();
    await t.page
      .locator(".player-row", { hasText: "Kim Lee" })
      .locator(".badge", { hasText: "Not saved" })
      .waitFor();
    await shot(t, "rollcall-held");
    await t.page.getByRole("button", { name: "Discard" }).click();
    await t.page.getByRole("button", { name: "Discard all" }).waitFor();
    await shot(t, "rollcall-held-discard");
    await t.page.getByRole("button", { name: "Discard all" }).click();
    await t.page.locator(".player-row.is-exception").waitFor({
      state: "detached",
    });
    await noOverflow(t, `held ${size[0]}`);
    await t.context.close();
  }

  // A conflict shows Keep and Replace.
  {
    const t = await open(size, samMarkedKim);
    await t.page.goto(url("/g1"));
    await t.page.locator(".player-row-label", { hasText: "Kim Lee" }).click();
    await t.page.locator(".conflict-line").waitFor();
    await t.page
      .locator(".player-row", { hasText: "Kim Lee" })
      .locator(".badge", { hasText: "Changed" })
      .waitFor();
    await t.page.getByRole("button", { name: "Review" }).click();
    await t.page.getByText("Sam marked late").waitFor();
    await t.page.getByText("You marked here").waitFor();
    await shot(t, "rollcall-conflict");
    const kept = await t.page.getByRole("button", { name: "Keep" }).count();
    assert.equal(kept, 1);
    const replaced = await t.written(() =>
      t.page.getByRole("button", { name: "Replace" }).click(),
    );
    assert.equal(replaced.status, "here");
    assert.equal(replaced.expectedVersion, 4);
    await t.page.locator(".conflict-line").waitFor({ state: "detached" });
    await t.page.locator(".gd-dock-line:not(.conflict-line)").waitFor();
    assert.equal(t.server.attendance.get("p1").status, "here");
    await t.context.close();
  }
  {
    const t = await open(size, samMarkedKim);
    await t.page.goto(url("/g1"));
    await t.page.locator(".player-row-label", { hasText: "Kim Lee" }).click();
    await t.page.getByRole("button", { name: "Review" }).click();
    await t.page.getByRole("button", { name: "Keep" }).click();
    await t.page.locator(".conflict-line").waitFor({ state: "detached" });
    assert.equal(t.server.attendance.get("p1").status, "late");
    assert.equal(t.server.attendance.get("p1").version, 4);
    await t.context.close();
  }

  // A new token after load: the mark is refused once, then saved.
  {
    const t = await open(size);
    await t.page.goto(url("/g1"));
    const kim = t.page.locator(".player-row-label", { hasText: "Kim Lee" });
    await kim.waitFor();
    t.server.csrf = "csrf-2";
    let attempts = 0;
    await t.written(
      () => kim.click(),
      (p) => p.personId === "p1" && ++attempts === 2,
    );
    await t.page.getByText("#19 Kim Lee · Here").waitFor();
    await kim.and(t.page.locator("[aria-pressed=true]")).waitFor();
    await t.page.getByText("Saving…").waitFor({ state: "detached" });
    assert.equal(t.server.refused, 1);
    assert.equal(t.server.attendance.get("p1").status, "here");
    const sent = t.writes.filter((p) => p.personId === "p1");
    assert.equal(sent.length, 2);
    assert.equal(new Set(sent.map((p) => p.opId)).size, 1);
    await t.context.close();
  }
}
