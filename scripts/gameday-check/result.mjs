import assert from "node:assert/strict";

const held = (goalsFor, goalsAgainst, over = {}) => ({
  goalsFor,
  goalsAgainst,
  decidedIn: "REG",
  result: null,
  source: null,
  words: `${goalsFor}–${goalsAgainst}`,
  unofficial: false,
  ...over,
});

/** Result on Wrap-up: enter and edit on the board, a stale write, offline, a league review. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, game, now } = h;
  const started = (over = {}) =>
    game("g1", { status: "final", startsAt: now - 3600, ...over });
  const wrap = (t) => t.page.locator(".rally-wrap-up");
  const goals = (t, team) =>
    wrap(t).getByRole("textbox", { name: `${team}, goals` });
  const save = (t) => wrap(t).getByRole("button", { name: "Save score" });
  const block = (t, name) => wrap(t).getByRole("button", { name });
  const confirm = (t, words) =>
    t.page.getByRole("dialog", { name: `Save ${words}?` });
  /** Set both sides, press Save score and answer the question. */
  const enter = async (t, ours, theirs) => {
    await goals(t, "Blue Team").fill(ours);
    await goals(t, "Wolves").fill(theirs);
    await save(t).click();
    await confirm(t, `${ours}–${theirs}`)
      .getByRole("button", { name: "Save score" })
      .click();
  };

  // Enter: nothing is sent before the answer, then the write carries the op id and what the device saw.
  {
    const t = await open(size, (s) => {
      s.games = [started()];
      s.action = (route, payload) => {
        if (payload.action !== "result-enter") return;
        const current = held(
          Number(payload.goalsFor),
          Number(payload.goalsAgainst),
        );
        s.games[0].result = current;
        s.revision += 1;
        return route.fulfill({
          json: { saved: true, changed: true, current, revision: s.revision },
        });
      };
    });
    await t.page.goto(`${url("/g1")}&tab=after`);
    const board = wrap(t).getByRole("group", { name: /no score yet/ });
    await board.waitFor();
    await goals(t, "Wolves").waitFor();
    await wrap(t).getByRole("radiogroup", { name: "Ended in" }).waitFor();
    assert.equal(await save(t).isDisabled(), true, "no score, nothing to save");
    await noOverflow(t, "result form");
    await shot(t, "result-none");
    const before = await wrap(t).locator(".ui-score-entry").boundingBox();
    await goals(t, "Blue Team").fill("3");
    await goals(t, "Wolves").fill("2");
    await goals(t, "Wolves").blur();
    assert.deepEqual(
      await wrap(t).locator(".ui-score-entry").boundingBox(),
      before,
      "the board holds its place as it lights",
    );
    // A typed score is asked about before the step or the page is left.
    const leaving = t.page.getByRole("dialog", { name: "Discard changes?" });
    for (const away of [
      wrap(t).locator("button[aria-expanded=false]").first(),
      t.page.locator('a[href^="/apps/gameday?"]:visible').first(),
    ]) {
      await away.click();
      await leaving.getByRole("button", { name: "Cancel" }).click();
      await leaving.waitFor({ state: "hidden" });
      assert.equal(await goals(t, "Blue Team").inputValue(), "3");
    }
    await save(t).click();
    await confirm(t, "3–2").waitFor();
    assert.equal(t.writes.length, 0, "nothing is sent before the answer");
    await shot(t, "result-form");
    const sent = await t.written(() =>
      confirm(t, "3–2").getByRole("button", { name: "Save score" }).click(),
    );
    assert.deepEqual(
      {
        action: sent.action,
        goalsFor: sent.goalsFor,
        goalsAgainst: sent.goalsAgainst,
        decidedIn: sent.decidedIn,
        expected: sent.expected,
      },
      {
        action: "result-enter",
        goalsFor: "3",
        goalsAgainst: "2",
        decidedIn: "REG",
        expected: null,
      },
    );
    assert.match(sent.opId, /^[0-9a-f-]{36}$/);
    await block(t, /Final score.*3–2/).waitFor();
    // Edit: the board opens on the saved score, and the write says which score it replaces.
    await block(t, /^Final(?! score)/).click();
    await block(t, "Edit result").click();
    await goals(t, "Blue Team").waitFor();
    assert.equal(await goals(t, "Blue Team").inputValue(), "3");
    await goals(t, "Wolves").fill("4");
    await save(t).click();
    const second = await t.written(() =>
      confirm(t, "3–4").getByRole("button", { name: "Save score" }).click(),
    );
    assert.deepEqual(second.expected, {
      goalsFor: 3,
      goalsAgainst: 2,
      decidedIn: "REG",
    });
    await block(t, /Final score.*3–4/).waitFor();
    assert.equal(t.errors.length, 0, t.errors.join("\n"));
    await t.context.close();
  }

  // A score entered since: the server's sentence and score show, and nothing is overwritten.
  {
    const t = await open(size, (s) => {
      s.games = [started()];
      s.action = (route, payload) => {
        if (payload.action !== "result-enter") return;
        s.games[0].result = held(5, 1);
        s.revision += 1;
        return route.fulfill({
          json: {
            conflict: { current: held(5, 1), by: "Sam", at: now },
            revision: s.revision,
          },
        });
      };
    });
    await t.page.goto(`${url("/g1")}&tab=after`);
    await enter(t, "2", "1");
    await t.page.getByText("Sam changed the result: 5–1").first().waitFor();
    await block(t, /Final score.*5–1/).waitFor();
    assert.equal(await wrap(t).getByText("2–1").count(), 0);
    await shot(t, "result-stale");
    await t.context.close();
  }

  // Offline: the page says it is not saved, then it goes when the connection returns.
  {
    const t = await open(size, (s) => {
      s.games = [started()];
      s.action = (route, payload) => {
        if (payload.action !== "result-enter") return;
        const current = held(
          Number(payload.goalsFor),
          Number(payload.goalsAgainst),
        );
        s.games[0].result = current;
        return route.fulfill({
          json: { saved: true, changed: true, current, revision: s.revision },
        });
      };
    });
    await t.page.goto(`${url("/g1")}&tab=after`);
    await goals(t, "Wolves").waitFor();
    await t.context.setOffline(true);
    await enter(t, "1", "0");
    await wrap(t)
      .getByText(/1 not saved/)
      .waitFor();
    const row = block(t, /Final score.*1–0/);
    await row.waitFor();
    // The page moves on after the win; measure the row once it lies still.
    await wrap(t).getByRole("button", { name: "Done" }).waitFor();
    await settled(t);
    const before = await row.boundingBox();
    await shot(t, "result-offline");
    const replay = t.answered(
      (payload) => payload.action === "result-enter" && payload.gameId === "g1",
    );
    await t.context.setOffline(false);
    const acknowledgement = await replay;
    assert.equal(acknowledgement.status(), 200);
    assert.equal((await acknowledgement.json()).saved, true);
    await wrap(t)
      .getByText(/not saved/)
      .waitFor({ state: "detached" });
    await settled(t);
    assert.equal(
      (await row.boundingBox()).height,
      before.height,
      "the row keeps its height once sent",
    );
    await block(t, /^Final(?! score)/).click();
    await block(t, "Edit result").waitFor();
    await t.context.close();
  }

  // The league has reported: no form, the review shows the facts and both choices.
  {
    const review = {
      id: "r1",
      kind: "result",
      what: "Result",
      league: "Win 4–3",
      ours: "Loss 3–4",
      choices: [
        { decision: "apply", label: "Use league", target: null },
        { decision: "keep", label: "Keep ours", target: null },
      ],
    };
    const t = await open(size, (s) => {
      s.games = [
        started({
          result: held(4, 3, { source: "league" }),
          leagueChanges: [review],
        }),
      ];
    });
    await t.page.goto(`${url("/g1")}&tab=after`);
    await block(t, /^Final(?! score).*4–3/).click();
    await wrap(t)
      .getByText(/Win 4–3/)
      .waitFor();
    assert.equal(
      await block(t, /Edit result/).count(),
      0,
      "a league result is not edited here",
    );
    assert.equal(await goals(t, "Wolves").count(), 0);
    await block(t, "Use league").waitFor();
    await block(t, "Keep ours").waitFor();
    await noOverflow(t, "result review");
    assert.ok(
      await wrap(t)
        .locator(".ui-score-entry__crest, .ui-score-entry__name")
        .evaluateAll((nodes) =>
          nodes.every((node) => {
            const { left, right } = node.getBoundingClientRect();
            return left >= 0 && right <= innerWidth;
          }),
        ),
      "both teams are whole on the final board",
    );
    await shot(t, "result-review");
    const decided = await t.written(() => block(t, "Keep ours").click());
    assert.deepEqual(
      { action: decided.action, id: decided.id, decision: decided.decision },
      { action: "league-decide", id: "r1", decision: "keep" },
    );
    await t.context.close();
  }

  // A game that has not started has no score to act on.
  {
    const t = await open(size, (s) => {
      s.games = [game("g1", { status: "scheduled", startsAt: now + 3600 })];
    });
    await t.page.goto(`${url("/g1")}&tab=after`);
    await block(t, /Final score/).click();
    await wrap(t).getByText("No score yet").first().waitFor();
    assert.equal(await goals(t, "Wolves").count(), 0);
    assert.equal(
      await block(t, /Save score|Enter result|Edit result/).count(),
      0,
      "no entry before the game",
    );
    await t.context.close();
  }
}

/** Every finite animation of the page has ended. */
const settled = (t) =>
  t.page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {})),
    ),
  );
