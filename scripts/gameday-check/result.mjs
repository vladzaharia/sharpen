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

/** Result on Wrap-up: enter and edit in the sheet, a stale write, offline, a league review. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, game, now } = h;
  const started = (over = {}) =>
    game("g1", { status: "final", startsAt: now - 3600, ...over });
  const line = (t) => t.page.locator(".gd-result");

  // Enter: the form checks the score, then the write carries the op id and what the device saw.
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
    await line(t).getByText("No result").waitFor();
    const before = await line(t).boundingBox();
    await shot(t, "result-none");
    await line(t).getByRole("button", { name: "Enter result" }).click();
    const sheet = t.page.getByRole("dialog", { name: "Enter result" });
    await sheet.getByLabel("Blue Team").waitFor();
    await sheet.getByLabel("Wolves").waitFor();
    await sheet.getByLabel("Ended in").waitFor();
    await noOverflow(t, "result form");
    await shot(t, "result-form");
    await sheet.getByLabel("Blue Team").fill("3");
    await sheet.getByRole("button", { name: "Save" }).click();
    await sheet.getByText("Required.").waitFor();
    assert.equal(t.writes.length, 0, "a bad score is not sent");
    await shot(t, "result-form-error");
    await sheet.getByLabel("Wolves").fill("2");
    const sent = await t.written(() =>
      sheet.getByRole("button", { name: "Save" }).click(),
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
    await line(t).getByText("3–2").waitFor();
    await line(t).getByRole("button", { name: "Edit result" }).waitFor();
    // The hero above turns from a clock into the score, so only the line's own size holds.
    assert.equal(
      (await line(t).boundingBox()).height,
      before.height,
      "the result line keeps its height",
    );
    // Edit: the form opens on the saved score, and the write says which score it replaces.
    await line(t).getByRole("button", { name: "Edit result" }).click();
    const edit = t.page.getByRole("dialog", { name: "Edit result" });
    assert.equal(await edit.getByLabel("Blue Team").inputValue(), "3");
    await edit.getByLabel("Wolves").fill("4");
    const second = await t.written(() =>
      edit.getByRole("button", { name: "Save" }).click(),
    );
    assert.deepEqual(second.expected, {
      goalsFor: 3,
      goalsAgainst: 2,
      decidedIn: "REG",
    });
    await line(t).getByText("3–4").waitFor();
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
    await line(t).getByRole("button", { name: "Enter result" }).click();
    const sheet = t.page.getByRole("dialog", { name: "Enter result" });
    await sheet.getByLabel("Blue Team").fill("2");
    await sheet.getByLabel("Wolves").fill("1");
    await sheet.getByRole("button", { name: "Save" }).click();
    await t.page.getByText("Sam changed the result: 5–1").first().waitFor();
    await line(t).getByText("5–1").waitFor();
    assert.equal(await line(t).getByText("2–1").count(), 0);
    await shot(t, "result-stale");
    await t.context.close();
  }

  // Offline: the line says it is not saved, then it goes when the connection returns.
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
    await line(t).getByText("No result").waitFor();
    const before = await line(t).boundingBox();
    await t.context.setOffline(true);
    await line(t).getByRole("button", { name: "Enter result" }).click();
    const sheet = t.page.getByRole("dialog", { name: "Enter result" });
    await sheet.getByLabel("Blue Team").fill("1");
    await sheet.getByLabel("Wolves").fill("0");
    await sheet.getByRole("button", { name: "Save" }).click();
    await line(t).getByText("Not saved").waitFor();
    await line(t).getByText("1–0").waitFor();
    assert.equal(
      (await line(t).boundingBox()).height,
      before.height,
      "the line keeps its height offline",
    );
    await shot(t, "result-offline");
    const replay = t.answered(
      (payload) => payload.action === "result-enter" && payload.gameId === "g1",
    );
    await t.context.setOffline(false);
    const acknowledgement = await replay;
    assert.equal(acknowledgement.status(), 200);
    assert.equal((await acknowledgement.json()).saved, true);
    await line(t).getByText("Not saved").waitFor({ state: "detached" });
    await line(t).getByRole("button", { name: "Edit result" }).waitFor();
    await line(t).getByText("1–0").waitFor();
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
    await line(t).getByText("4–3").waitFor();
    assert.equal(
      await line(t)
        .getByRole("button", { name: /Edit result/ })
        .count(),
      0,
      "a league result is not edited here",
    );
    await line(t).getByRole("button", { name: "Review result" }).click();
    const sheet = t.page.getByRole("dialog", { name: "Review result" });
    await sheet.getByRole("button", { name: "Use league" }).waitFor();
    await sheet.getByRole("button", { name: "Keep ours" }).waitFor();
    await sheet.getByText("Win 4–3").first().waitFor();
    assert.equal(await sheet.getByLabel("Wolves").count(), 0);
    await noOverflow(t, "result review");
    await shot(t, "result-review");
    const decided = await t.written(() =>
      sheet.getByRole("button", { name: "Keep ours" }).click(),
    );
    assert.deepEqual(
      { action: decided.action, id: decided.id, decision: decided.decision },
      { action: "league-decide", id: "r1", decision: "keep" },
    );
    await t.context.close();
  }

  // A game that has not started has no result line to act on.
  {
    const t = await open(size, (s) => {
      s.games = [game("g1", { status: "scheduled", startsAt: now + 3600 })];
    });
    await t.page.goto(`${url("/g1")}&tab=after`);
    await line(t).getByText("No result").waitFor();
    assert.equal(
      await line(t).getByRole("button").count(),
      0,
      "no entry before the game",
    );
    await t.context.close();
  }
}
