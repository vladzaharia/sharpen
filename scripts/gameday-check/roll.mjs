import assert from "node:assert/strict";
import { assertReadable, assertToastClear } from "../browser-media.mjs";
import { asSaid } from "../said.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
/** The same box, give or take the half pixel a scrolled page rounds away. */
const still = (now, then, message) => {
  for (const side of ["x", "y", "width", "height"])
    assert.ok(Math.abs(now[side] - then[side]) < 0.5, `${message}: ${side}`);
};
const mode = (page, name) =>
  page
    .getByRole("radiogroup", { name: "Mark as" })
    .getByRole("radio", { name, exact: true })
    .check();
const line = (page, name) =>
  page
    .getByRole("list", { name: "Players" })
    .getByRole("listitem")
    .filter({ hasText: name });

/** Roll call: a sweater takes the chosen mark, everybody at once, offline, held saves and conflicts. */
export async function run(h, size) {
  const { open, shot, noOverflow, samMarkedKim, url, now, game, people } = h;
  const roll = `${url("/g1")}&tab=roll`;
  const disc = h.sweater;
  // Marking one, then everybody left.
  {
    const t = await open(size);
    const p = t.page;
    await p.goto(roll);
    const kim = disc(t, "Kim Lee");
    await kim.waitFor();
    await assertReadable(
      p,
      ".rally-roll__board .ui-plate",
      "attendance jersey number",
    );
    // The lines stand beside the roll call on a desktop, behind "Details" below.
    assert.equal(
      await p.getByRole("region", { name: "Lineup" }).isVisible(),
      size[0] === "desktop",
    );
    await (await h.openList(t)).getByText("Running late").first().waitFor();
    await h.closeList(t);
    // The rink test: every sweater is a named button of at least 44 px, its state in words.
    for (const name of ["Kim Lee", "Jo Park", "Dana Cruz"]) {
      const box = await disc(t, name).boundingBox();
      assert.ok(
        box && box.width >= 44 && box.height >= 44,
        `${name} is ${box?.width}x${box?.height}`,
      );
    }
    assert.equal(await kim.getAttribute("aria-label"), "Lee, 19, not marked");
    const find = await button(p, "Find player").boundingBox();
    assert.ok(find && find.width >= 44 && find.height >= 44);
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
    await p.getByText("Lee here", { exact: true }).waitFor();
    // The turn goes on along the bench, and to nobody who is marked.
    assert.equal(
      await p.locator(".rally-roll__board [data-next]").count(),
      1,
      "one player is next",
    );
    assert.equal(await kim.getAttribute("data-next"), null);
    // Who is on the way wears a clock, and is still to be marked.
    assert.equal(
      await disc(t, "Jo Park").getAttribute("aria-label"),
      "Park, 12, running late, not marked",
    );
    if (size[0] === "phone") {
      const plate = kim.locator(".ui-plate");
      const before = (await plate.boundingBox()).width;
      await p.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      assert.ok(
        (await plate.boundingBox()).width > before,
        "The plate grows with the text",
      );
      await p.evaluate(() => {
        document.documentElement.style.removeProperty("font-size");
      });
    }
    // The same mark again clears; every other mark is chosen first. The sweater never moves.
    const place = await h.placed(kim);
    for (const [chosen, status, words] of [
      ["Here", null, "not marked"],
      ["Late", "late", "late"],
      ["No-show", "no_show", "no-show"],
      ["Excused", "excused", "excused"],
      ["Here", "here", "here"],
    ]) {
      await mode(p, chosen);
      const sent = await t.written(() => kim.click());
      assert.equal(sent.status, status);
      assert.equal(await kim.getAttribute("aria-label"), `Lee, 19, ${words}`);
      still(
        await h.placed(kim),
        place,
        "the sweater neither moves nor resizes",
      );
    }
    // No-show, then Undo.
    await mode(p, "No-show");
    const noShow = await t.written(() => disc(t, "Sam Ortiz").click());
    assert.equal(noShow.status, "no_show");
    const undo = await t.written(() => button(p, "Undo").click());
    assert.equal(undo.status, null);
    assert.equal(undo.expectedVersion, 0);
    await shot(t, "rollcall-marked");
    // Filters keep Not marked to those who are not marked.
    await h.openList(t);
    await p.getByRole("button", { name: /^Not marked/ }).click();
    assert.equal(await line(p, "Kim Lee").count(), 0);
    await p.getByRole("button", { name: /^All 6/ }).click();
    await h.closeList(t);
    // An Out player who shows up is asked first.
    const comes = async () =>
      (await h.findPlayer(t, "Max Hill"))
        .getByRole("button", { name: "Here", exact: true })
        .click();
    await comes();
    const anyway = p.getByRole("dialog", { name: "Here anyway?" });
    await anyway.waitFor();
    await shot(t, "rollcall-anyway");
    await anyway.getByRole("button", { name: "Cancel" }).click();
    await anyway.waitFor({ state: "detached" });
    const max = await t.written(async () => {
      await comes();
      await anyway.getByRole("button", { name: "Mark here" }).click();
    });
    assert.equal(max.personId, "p7");
    assert.equal(max.status, "here");
    await h.openList(t);
    await p.getByRole("button", { name: /^Mark \d+ here and finish$/ }).click();
    const all = await t.written(() =>
      p
        .getByRole("dialog", { name: /here and finish\?$/ })
        .getByRole("button", { name: /^Mark \d+ here and finish$/ })
        .click(),
    );
    assert.equal(all.action, "attendance-all-showed");
    await h.closeList(t);
    await p.getByText(/^Roll call by Vlad/).waitFor();
    await noOverflow(t, "rollcall");
    await shot(t, "rollcall-confirmed");
    await t.context.close();
  }

  // A long name and a new mark never resize a sweater.
  {
    const long = "Bartholomew Montgomery-Featherstonehaugh";
    const t = await open(size, (s) => {
      s.games = [
        game("g1", {
          people: people.map((p) => (p.id === "p2" ? { ...p, name: long } : p)),
        }),
      ];
    });
    await t.page.goto(roll);
    const sam = disc(t, long);
    await sam.waitFor();
    const box = await h.placed(sam);
    for (const [chosen, status] of [
      ["Here", "here"],
      ["Late", "late"],
      ["No-show", "no_show"],
      ["Excused", "excused"],
      ["Excused", null],
    ]) {
      await mode(t.page, chosen);
      // The mode falls back to Here after a press, so choosing it again replaces.
      const sent = await t.written(() => sam.click());
      assert.equal(sent.status, status);
      still(
        await h.placed(sam),
        box,
        `the sweater holds its size at ${status ?? "unmarked"}`,
      );
    }
    await noOverflow(t, "rollcall-long-name");
    await t.context.close();
  }

  // After the start the list offers no-show for those still missing.
  {
    const t = await open(
      size,
      (s) => (s.games = [game("g1", { startsAt: now - 600 })]),
    );
    await t.page.goto(roll);
    await h.openList(t);
    await button(t.page, "Mark 6 no-shows").click();
    await shot(t, "rollcall-noshow-confirm");
    const sent = await t.written(() => button(t.page, "Mark no-shows").click());
    assert.equal(sent.status, "no_show");
    await h.closeList(t);
    await t.page.getByText(/^Roll call by Vlad/).waitFor();
    await t.context.close();
  }

  // Offline, then back online: the marks are saved in order.
  {
    const t = await open(size);
    await t.page.goto(roll);
    await disc(t, "Kim Lee").waitFor();
    await t.context.setOffline(true);
    // Rapid taps on one sweater are one change carrying the latest value.
    for (let i = 0; i < 3; i++) await disc(t, "Kim Lee").click();
    await disc(t, "Sam Ortiz").click();
    await t.page.getByText("Offline · 2 not saved").waitFor();
    // A mark that is not saved yet says so, in words.
    await t.page.getByText("2 marks wait for a signal").waitFor();
    await h.openList(t);
    for (const name of ["Kim Lee", "Sam Ortiz"])
      await line(t.page, name)
        .getByText(/Waits for a signal/)
        .waitFor();
    await h.closeList(t);
    await shot(t, "rollcall-offline");
    const before = t.writes.length;
    await t.context.setOffline(false);
    await t.page.getByText(asSaid("2 changes saved.")).waitFor();
    await assertToastClear(t.page, `offline ${size[0]}`);
    // A press on it puts it away.
    await t.page.getByText(asSaid("2 changes saved.")).click();
    await t.page.locator(".toast").waitFor({ state: "detached" });
    const seen = t.writes.slice(before);
    assert.deepEqual(
      seen.map((p) => [p.personId, p.status]),
      [
        ["p1", "here"],
        ["p2", "here"],
      ],
    );
    assert.equal(new Set(seen.map((p) => p.opId)).size, 2);
    await t.page
      .getByText(/^(2 marks wait|2 marks to send)/)
      .waitFor({ state: "detached" });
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
    await t.page.goto(roll);
    // The sender only sends a mark once it is stored.
    await t.written(() => disc(t, "Kim Lee").click());
    await t.page.getByText(/^(1 mark waits|1 mark to send)/).waitFor();
    await t.page.reload();
    await t.page.getByText(/^(1 mark waits|1 mark to send)/).waitFor();
    fail = false;
    await t.page.evaluate(() => window.dispatchEvent(new Event("online")));
    await t.page
      .getByText(/^(1 mark waits|1 mark to send)/)
      .waitFor({ state: "detached" });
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
    await t.page.goto(roll);
    await disc(t, "Kim Lee").click();
    await (await h.openList(t)).getByText(/Couldn’t save/).waitFor();
    await h.closeList(t);
    await shot(t, "rollcall-held");
    await t.page.getByRole("button", { name: "Discard" }).click();
    await t.page.getByRole("button", { name: "Discard all" }).waitFor();
    await shot(t, "rollcall-held-discard");
    await t.page.getByRole("button", { name: "Discard all" }).click();
    await t.page
      .getByText(/^(1 mark waits|1 mark to send)/)
      .waitFor({ state: "detached" });
    await t.page
      .getByRole("button", { name: "Discard all" })
      .waitFor({ state: "detached" });
    await noOverflow(t, `held ${size[0]}`);
    await t.context.close();
  }

  // A conflict is one line with both marks: keep theirs, or use mine.
  const meanwhile = (t) => t.page.locator(".rally-roll__meanwhile");
  {
    const t = await open(size, samMarkedKim);
    await t.page.goto(roll);
    await disc(t, "Kim Lee").click();
    await meanwhile(t).getByText(asSaid("Sam: Kim is late.")).waitFor();
    await shot(t, "rollcall-conflict");
    const replaced = await t.written(() => button(t.page, "Use here").click());
    assert.equal(replaced.status, "here");
    assert.equal(replaced.expectedVersion, 4);
    await meanwhile(t).waitFor({ state: "detached" });
    assert.equal(t.server.attendance.get("p1").status, "here");
    await t.context.close();
  }
  {
    const t = await open(size, samMarkedKim);
    await t.page.goto(roll);
    await disc(t, "Kim Lee").click();
    await button(t.page, "Keep late").click();
    await meanwhile(t).waitFor({ state: "detached" });
    assert.equal(t.server.attendance.get("p1").status, "late");
    assert.equal(t.server.attendance.get("p1").version, 4);
    await t.context.close();
  }

  // A new token after load: the mark is refused once, then saved.
  {
    const t = await open(size);
    await t.page.goto(roll);
    const kim = disc(t, "Kim Lee");
    await kim.waitFor();
    t.server.csrf = "csrf-2";
    let attempts = 0;
    await t.written(
      () => kim.click(),
      (p) => p.personId === "p1" && ++attempts === 2,
    );
    await t.page.getByText("Lee here", { exact: true }).waitFor();
    await t.page
      .getByText(/^(1 mark waits|1 mark to send)/)
      .waitFor({ state: "detached" });
    assert.equal(t.server.refused, 1);
    assert.equal(t.server.attendance.get("p1").status, "here");
    const sent = t.writes.filter((p) => p.personId === "p1");
    assert.equal(sent.length, 2);
    assert.equal(new Set(sent.map((p) => p.opId)).size, 1);
    await t.context.close();
  }
}
