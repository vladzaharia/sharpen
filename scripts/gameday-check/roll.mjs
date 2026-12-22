import assert from "node:assert/strict";
import { assertReadable, assertToastClear } from "../browser-media.mjs";

/** The disc that marks a player: a button named for the player, whatever its state. */
const disc = (page, name) =>
  page
    .getByRole("button", { name: `${name}: `, exact: false })
    .filter({ has: page.locator(".roll-disc__face") })
    .first();

/** Roll call: the disc's cycle, All showed, offline, held saves and conflicts. */
export async function run(h, size) {
  const { open, shot, noOverflow, samMarkedKim, url, now, game, people } = h;
  // Marking, All showed.
  {
    const t = await open(size);
    await t.page.goto(url("/g1"));
    const kim = disc(t.page, "Kim Lee");
    await kim.waitFor();
    await t.page
      .locator(".roll-row")
      .getByText("Running late", { exact: true })
      .waitFor();
    await assertReadable(
      t.page,
      ".gd-roll .jersey-disc",
      "attendance jersey number",
    );
    if (size[0] === "desktop") {
      await assertReadable(t.page, ".gd-roll-rink .rink-name", "lineup name");
    } else {
      assert.ok(!(await t.page.locator(".gd-roll-rink").isVisible()));
    }
    // The rink test: every disc is a named button of at least 44 px, its state in words.
    for (const name of ["Kim Lee", "Jo Park", "Dana Cruz"]) {
      const box = await disc(t.page, name).boundingBox();
      assert.ok(
        box && box.width >= 44 && box.height >= 44,
        `${name} is ${box?.width}x${box?.height}`,
      );
    }
    assert.match(
      await kim.getAttribute("aria-label"),
      /^#19 Kim Lee: not marked\. Mark here$/,
    );
    assert.match(
      await disc(t.page, "Jo Park").getAttribute("aria-label"),
      /running late, not marked\. Mark late$/,
    );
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
    assert.match(
      await kim.getAttribute("aria-label"),
      /Kim Lee: here\. Mark late$/,
    );
    if (size[0] === "phone") {
      await t.page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      const plate = kim.locator(".jersey-disc");
      assert.ok(
        await plate.evaluate(
          (node) =>
            node.querySelector("svg").clientWidth === node.clientWidth &&
            node.clientWidth >= 64,
        ),
        "The plate and its mark grow with the text",
      );
      await t.page.evaluate(() => {
        document.documentElement.style.removeProperty("font-size");
      });
    }
    // The disc cycles Here, Late, No-show, Excused, Not marked, Here; the row never moves.
    const rowBox = await t.page
      .locator(".player-row", { hasText: "Kim Lee" })
      .boundingBox();
    for (const [status, words] of [
      ["late", /Kim Lee: late\. Mark no-show$/],
      ["no_show", /Kim Lee: no-show\. Mark excused$/],
      ["excused", /Kim Lee: excused\. Clear$/],
      [null, /Kim Lee: not marked\. Mark here$/],
      ["here", /Kim Lee: here\. Mark late$/],
    ]) {
      const sent = await t.written(() => kim.click());
      assert.equal(sent.status, status);
      assert.match(await kim.getAttribute("aria-label"), words);
      const now = await t.page
        .locator(".player-row", { hasText: "Kim Lee" })
        .boundingBox();
      assert.deepEqual(
        [now.x, now.y, now.width, now.height],
        [rowBox.x, rowBox.y, rowBox.width, rowBox.height],
        "the row neither moves nor resizes",
      );
    }
    await t.page.getByText("#19 Kim Lee · Here").waitFor();
    await t.page.getByText(/^Next #/).waitFor();
    // A running-late player is marked Late with one tap.
    const jo = await t.written(() => disc(t.page, "Jo Park").click());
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
    await disc(t.page, "Max Hill").click();
    const anyway = t.page.getByRole("dialog", { name: "Here anyway?" });
    await anyway.waitFor();
    await shot(t, "rollcall-anyway");
    await anyway.getByRole("button", { name: "Cancel" }).click();
    await anyway.waitFor({ state: "detached" });
    const max = await t.written(async () => {
      await disc(t.page, "Max Hill").click();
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

  // A long name and a new badge never resize the row.
  {
    const long = "Bartholomew Montgomery-Featherstonehaugh";
    const t = await open(size, (s) => {
      s.games = [
        game("g1", {
          people: people.map((p) => (p.id === "p2" ? { ...p, name: long } : p)),
        }),
      ];
    });
    await t.page.goto(url("/g1"));
    const sam = disc(t.page, long);
    await sam.waitFor();
    const row = t.page.locator(".player-row", { hasText: long });
    const box = await row.boundingBox();
    for (const status of ["here", "late", "no_show", "excused", null]) {
      const sent = await t.written(() => sam.click());
      assert.equal(sent.status, status);
      const next = await row.boundingBox();
      assert.deepEqual(
        [next.x, next.y, next.width, next.height],
        [box.x, box.y, box.width, box.height],
        `the row holds its size at ${status}`,
      );
    }
    await noOverflow(t, "rollcall-long-name");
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
    await disc(t.page, "Kim Lee").waitFor();
    await t.context.setOffline(true);
    // Rapid taps on one row are one change carrying the latest value.
    for (let i = 0; i < 3; i++) await disc(t.page, "Kim Lee").click();
    await disc(t.page, "Sam Ortiz").click();
    await t.page.getByText("Offline · 2 not saved").waitFor();
    // A mark that is not saved yet is drawn differently from a saved one.
    assert.equal(await t.page.locator(".player-row.is-queued").count(), 2);
    // Not by colour alone: the words "To send" and a dashed ring.
    assert.equal(
      await t.page
        .locator(".player-row .badge", { hasText: "To send" })
        .count(),
      2,
    );
    assert.equal(
      await t.page
        .locator(".roll-disc--queued")
        .first()
        .evaluate((node) => getComputedStyle(node, "::after").borderTopStyle),
      "dashed",
    );
    // The disc itself says the mark is not saved yet.
    const note = await disc(t.page, "Kim Lee").getAttribute("aria-describedby");
    assert.equal(
      (await t.page.locator(`[id="${note}"]`).textContent()).trim(),
      "To send",
    );
    assert.match(
      await disc(t.page, "Kim Lee").getAttribute("aria-label"),
      /Kim Lee: no-show\. Mark excused$/,
    );
    await shot(t, "rollcall-offline");
    const before = t.writes.length;
    await t.context.setOffline(false);
    await t.page.getByText("2 changes saved.").waitFor();
    await assertToastClear(t.page, `offline ${size[0]}`);
    // A press on it puts it away.
    await t.page.getByText("2 changes saved.").click();
    await t.page.locator(".toast").waitFor({ state: "detached" });
    const seen = t.writes.slice(before);
    assert.deepEqual(
      seen.map((p) => [p.personId, p.status]),
      [
        ["p1", "no_show"],
        ["p2", "here"],
      ],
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
    await t.written(() => disc(t.page, "Kim Lee").click());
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
    await t.page.locator(".game-hero .crest").first().waitFor();
    await disc(t.page, "Kim Lee").click();
    await t.page
      .locator(".player-row", { hasText: "Kim Lee" })
      .locator(".badge", { hasText: "Couldn’t save" })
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
    await disc(t.page, "Kim Lee").click();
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
    await disc(t.page, "Kim Lee").click();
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
    const kim = disc(t.page, "Kim Lee");
    await kim.waitFor();
    t.server.csrf = "csrf-2";
    let attempts = 0;
    await t.written(
      () => kim.click(),
      (p) => p.personId === "p1" && ++attempts === 2,
    );
    await t.page.getByText("#19 Kim Lee · Here").waitFor();
    await t.page.getByText("Saving…").waitFor({ state: "detached" });
    assert.equal(t.server.refused, 1);
    assert.equal(t.server.attendance.get("p1").status, "here");
    const sent = t.writes.filter((p) => p.personId === "p1");
    assert.equal(sent.length, 2);
    assert.equal(new Set(sent.map((p) => p.opId)).size, 1);
    await t.context.close();
  }
}
