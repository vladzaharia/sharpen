import assert from "node:assert/strict";
import { assertToastClear } from "../browser-media.mjs";
import { asSaid } from "../said.mjs";

/** Someone else changed it first. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, now, lineupGame } = h;
  // A player's sweater on the lineup's ice, by name.
  const onIce = (t, name) =>
    t.page
      .getByRole("region", { name: "Lineup", exact: true })
      .getByRole("button", {
        name: new RegExp(`, ${name.split(" ").at(-1)}, \\d`),
      });
  // After, offline then back online: the receipt leaves After's content clear.
  {
    // Wrap-up opens with the puck drop.
    const t = await open(size, (s) => (s.games[0].startsAt = now - 600));
    await t.page.goto(`${url("/g1")}&tab=after`);
    await t.page.getByRole("button", { name: /^Who played\?/ }).click();
    await h.sweater(t, "Hollander").waitFor();
    await t.context.setOffline(true);
    await h.markAs(await h.findPlayer(t, "Hollander"), "Here");
    await t.page.keyboard.press("Escape");
    // The app's one strip says what waits.
    await t.page
      .getByText(/1 to send/)
      .first()
      .waitFor();
    await t.context.setOffline(false);
    await t.page.locator(".toast").waitFor();
    // The page is held in its place while the sheet goes.
    await t.page.waitForFunction(
      () => !document.querySelector(".layer-leaving"),
    );
    await assertToastClear(t.page, `after ${size[0]}`);
    await t.context.close();
  }

  // Someone else got there first: a move offers Try again or Discard.
  {
    const t = await open(size, (s) => {
      const seen = lineupGame();
      s.games = [lineupGame()];
      s.games[0].roster = { ...s.games[0].roster, revision: 4 };
      s.shown.set("g1", seen);
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    await onIce(t, "Wu").click();
    const first = await t.written(
      () =>
        h
          .layer(t, "Wu")
          .getByRole("button", { name: /swap with Conway$/ })
          .click(),
      (p) => p.action === "roster-move",
    );
    assert.equal(first.expectedRevision, 3);
    // One held change is settled where it happened: theirs, mine and both answers.
    const meanwhile = t.page.locator(".rally-roll__meanwhile");
    await meanwhile.getByText(/^Dolo changed the lineup\./).waitFor();
    await meanwhile.getByText(/You moved Wu to Pair 1\./).waitFor();
    await meanwhile.getByRole("button", { name: "Discard" }).waitFor();
    await noOverflow(t, "move conflict");
    await shot(t, "move-conflict");
    const retried = await t.written(
      () => t.page.getByRole("button", { name: "Try again" }).click(),
      (p) => p.action === "roster-move",
    );
    assert.equal(retried.expectedRevision, 4);
    await meanwhile.waitFor({ state: "detached" });
    assert.equal(t.server.games[0].roster.revision, 5);
    await t.context.close();
  }

  // An answer someone else changed: taps while it is held join the same
  // review, and Replace sends the latest one on their version.
  {
    const t = await open(size, (s) => {
      const seen = lineupGame();
      s.games = [lineupGame()];
      s.games[0].answers = s.games[0].answers.map((a) =>
        a.personId === "p7"
          ? { ...a, status: "in", by: "Dolo", version: 1 }
          : a,
      );
      s.shown.set("g1", seen);
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    await t.page.getByRole("button", { name: "Out 1", exact: true }).click();
    await t.page.getByRole("button", { name: "Reilly", exact: true }).click();
    const sheet = h.layer(t, "Reilly");
    // The word takes the press, as under a finger; the radio itself takes none.
    const answers = sheet.getByRole("radiogroup", { name: "Answer" });
    const reply = (name) => answers.getByText(name, { exact: true }).click();
    await t.written(
      () => reply("Maybe"),
      (p) => p.action === "availability-for",
    );
    const meanwhile = t.page.locator(".rally-roll__meanwhile");
    await meanwhile.waitFor({ state: "attached" });
    const before = t.writes.length;
    await reply("Out");
    await answers.getByRole("radio", { name: "Out", checked: true }).waitFor();
    await t.page.keyboard.press("Escape");
    // The lineup waits for the answer: Publish keeps its label and looks disabled; the line says why.
    const publish = t.page.getByRole("button", {
      name: /^(Publish|Update) lineup$/,
    });
    await publish.and(t.page.locator(":disabled")).waitFor();
    // Whose answer it is, what they said and what mine would be.
    await meanwhile.getByText(asSaid("Dolo answered in for Reilly.")).waitFor();
    await meanwhile.getByRole("button", { name: "Keep in" }).waitFor();
    assert.equal(t.writes.length, before, "a held row sends nothing more");
    await noOverflow(t, "answer conflict");
    await shot(t, "answer-conflict");
    const replaced = await t.written(
      () => t.page.getByRole("button", { name: "Use out" }).click(),
      (p) => p.action === "availability-for",
    );
    assert.deepEqual([replaced.status, replaced.expectedVersion], ["out", 1]);
    await meanwhile.waitFor({ state: "detached" });
    await t.context.close();
  }

  // The MVP someone else chose: Keep leaves theirs.
  {
    const t = await open(size, (s) => {
      const seen = lineupGame({ startsAt: now - 2 * 3600 });
      s.games = [
        lineupGame({
          startsAt: now - 2 * 3600,
          mvp: {
            personId: "p3",
            by: "Dolo",
            byId: "dp2",
            at: now,
            version: 0,
          },
        }),
      ];
      s.shown.set("g1", seen);
    });
    await t.page.goto(`${url("/g1")}&tab=after`);
    // The wrap-up's own block: a sweater is chosen, then saved.
    await t.page.getByRole("button", { name: /^MVP/ }).click();
    await t.page
      .getByRole("group", { name: "MVP" })
      .getByRole("button", { name: /^Hollander, 24/ })
      .click();
    await t.written(
      () => t.page.getByRole("button", { name: "Save MVP" }).click(),
      (p) => p.action === "mvp-set",
    );
    // Both names are said: theirs in the line and on Keep, mine on Use.
    const meanwhile = t.page.locator(".rally-roll__meanwhile");
    await meanwhile.getByText("Dolo chose Dunlop").waitFor();
    await meanwhile.getByRole("button", { name: "Use Hollander" }).waitFor();
    await shot(t, "mvp-conflict");
    const before = t.writes.length;
    await meanwhile.getByRole("button", { name: "Keep Dunlop" }).click();
    await meanwhile.waitFor({ state: "detached" });
    assert.equal(t.writes.length, before);
    assert.equal(t.server.games[0].mvp.personId, "p3");
    await t.context.close();
  }
  // A refused change with more behind it: Discard drops only the held one.
  {
    const t = await open(size, (s) => {
      s.action = (route, payload) => {
        if (payload.personId === "p1")
          return route.fulfill({
            status: 403,
            json: { error: "Not allowed.", code: "not-captain" },
          });
      };
    });
    await t.page.goto(url("/g1"));
    await h.sweater(t, "Hollander").click();
    const list = await h.openList(t);
    await list
      .getByRole("listitem")
      .filter({ hasText: "Hollander" })
      .getByText(/Couldn’t save/)
      .waitFor();
    await h.closeList(t);
    await h.sweater(t, "Dunlop").click();
    await t.page.getByRole("button", { name: "Discard 2 changes" }).click();
    const jo = await t.written(
      () =>
        t.page.getByRole("button", { name: "Discard the held change" }).click(),
      (p) => p.personId === "p3",
    );
    assert.equal(jo.status, "here");
    await t.page.getByText("Saving…").waitFor({ state: "detached" });
    assert.equal(t.server.attendance.get("p3").status, "here");
    assert.equal(t.server.attendance.has("p1"), false);
    await t.context.close();
  }
}
