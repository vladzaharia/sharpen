import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";

const score = (goalsFor, goalsAgainst, over = {}) => ({
  goalsFor,
  goalsAgainst,
  decidedIn: "REG",
  result: null,
  source: null,
  words: `${goalsFor}–${goalsAgainst}`,
  unofficial: true,
  ...over,
});
const goal = (scorerId, ...assistIds) => ({ scorerId, assistIds });

/** Our goals on Wrap-up: named on the night in three presses, taken back, saved, and the league's own. */
export async function run(h, size) {
  const { open, layer, shot, noOverflow, url, game, now, nameGoals } = h;
  const over = (setup) => (s) => {
    s.games = [game("g1", { status: "final", startsAt: now - 7200 })];
    setup(s.games[0], s);
  };
  const night =
    (ours, theirs, goals = []) =>
    (g) => {
      g.result = score(ours, theirs);
      g.nightGoals = nameGoals(g, goals);
    };
  const wrap = (t) => t.page.locator(".rally-wrap-up");
  const block = (t) => wrap(t).getByRole("button", { name: /^Goals/ });
  const rows = (t) => wrap(t).getByRole("list", { name: "Goals" });
  const task = layer;
  const press = (t, name) =>
    t.page
      .locator(".rally-wrap-up__picks")
      .getByRole("button", { name })
      .click();
  const foot = (t, name) =>
    t.page.locator(".layer-footer").getByRole("button", { name });
  const start = async (setup) => {
    const t = await open(size, over(setup));
    await t.page.goto(`${url("/g1")}&tab=after`);
    return t;
  };
  const show = async (t) => {
    await block(t).waitFor();
    if ((await block(t).getAttribute("aria-expanded")) !== "true")
      await block(t).click();
    await rows(t).waitFor();
  };
  const end = async (t) => {
    assert.equal(t.errors.length, 0, t.errors.join("\n"));
    await t.context.close();
  };

  // The score is saved, and its goals open next. A goal with one helper is three presses.
  {
    const t = await start((g, s) => {
      s.action = (route, payload) => {
        if (payload.action !== "result-enter") return;
        night(Number(payload.goalsFor), Number(payload.goalsAgainst))(g);
        s.revision += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: g.result,
            revision: s.revision,
          },
        });
      };
    });
    const goals = (team) =>
      wrap(t).getByRole("textbox", { name: `${team}, goals` });
    await goals("Blue Team").fill("3");
    await goals("Wolves").fill("2");
    await wrap(t).getByRole("button", { name: "Save score" }).click();
    await t.page
      .getByRole("dialog", { name: "Save 3–2?" })
      .getByRole("button", { name: "Save score" })
      .click();
    await rows(t).waitFor();
    assert.equal(await rows(t).getByRole("listitem").count(), 3);
    await noOverflow(t, "goals to name");
    await shot(t, "goals-none");
    await wrap(t).getByRole("button", { name: "Name goals" }).click();
    await task(t, "Who scored?").waitFor();
    assert.equal(await foot(t, "Undo").isDisabled(), true);
    assert.equal(await foot(t, "Save").isDisabled(), true);
    await shot(t, "goals-scorer");
    await press(t, /Ortiz/);
    await task(t, "Assists").waitFor();
    await press(t, /Lee/);
    await shot(t, "goals-assists");
    await foot(t, "Next goal").click();
    await task(t, "Who scored?").waitFor();
    await t.page.getByText("Goal 2 of 3").first().waitFor();

    // Undo takes back the goal just named and stands at it again.
    await foot(t, "Undo").click();
    await t.page.getByText("Goal 1 of 3").first().waitFor();
    assert.equal(await foot(t, "Save").isDisabled(), true);
    await press(t, /Ortiz/);
    await press(t, /Lee/);
    await foot(t, "Next goal").click();
    await t.page.getByRole("button", { name: "Nobody named" }).click();
    await t.page.getByText("Goal 3 of 3").first().waitFor();
    const pane = t.page.locator(".layer-footer");
    const before = await pane.boundingBox();
    await shot(t, "goals-third");
    await press(t, /Park/);
    await task(t, "Assists").waitFor();
    assert.deepEqual(await pane.boundingBox(), before, "the plates stay put");
    await press(t, /Lee/);
    await press(t, /Ortiz/);
    // A third helper takes the second one's place.
    await press(t, /Hill/);
    const sent = await t.written(() => foot(t, "Save").click());
    assert.deepEqual(
      [sent.action, sent.version, sent.goals],
      [
        "goals-set",
        "v1",
        [goal("p2", "p1"), goal(null), goal("p3", "p1", "p7")],
      ],
    );
    await t.page.getByText("Goals saved").first().waitFor();
    await task(t, "Assists").waitFor({ state: "detached" });
    await show(t);
    await rows(t).getByText("Nobody named").waitFor();
    await noOverflow(t, "goals named");
    await shot(t, "goals-named");
    await end(t);
  }

  // Somebody else named goals meanwhile: theirs stand, and naming goes on from there.
  {
    const t = await start(night(3, 0, [goal("p2", "p1")]));
    await show(t);
    await shot(t, "goals-some");
    await wrap(t).getByRole("button", { name: "Name goals" }).click();
    await press(t, /Park/);
    t.server.games[0].nightGoals = nameGoals(t.server.games[0], [
      goal("p4"),
      goal("p4", "p3"),
    ]);
    t.server.revision += 1;
    // Whether the page read it first or not, the list that was changed here is the one that is sent.
    const sent = await t.written(() =>
      t.page
        .locator(".layer-footer")
        .getByRole("button", { name: "Next goal" })
        .click()
        .then(() => press(t, /Hill/))
        .then(() => foot(t, "Save").click()),
    );
    assert.equal(sent.version, "v1");
    await t.page.getByText("Sam changed the goals").first().waitFor();
    await t.page.getByText("Goal 3 of 3").first().waitFor();
    await shot(t, "goals-conflict");
    await press(t, /Wu/);
    const again = await t.written(() => foot(t, "Save").click());
    assert.deepEqual(
      [again.version, again.goals],
      ["v2", [goal("p4"), goal("p4", "p3"), goal("p4")]],
    );
    await t.page.getByText("Hat trick for Alex").first().waitFor();
    // Every goal of a shutout is named, so the score after each is known.
    await show(t);
    await rows(t).getByText("2–0").waitFor();
    await shot(t, "goals-shutout");
    await end(t);
  }

  // A refusal stands in the task in the server's words, and what was named stays.
  {
    const t = await start((g, s) => {
      night(1, 0)(g);
      s.action = (route, payload) =>
        payload.action === "goals-set"
          ? route.fulfill({
              status: 409,
              json: {
                error: "The league's goals are in.",
                code: "game-closed",
              },
            })
          : undefined;
    });
    await show(t);
    await wrap(t).getByRole("button", { name: "Name goals" }).click();
    await press(t, /Ortiz/);
    // Closing now offers to keep what was named.
    await task(t, "Assists").getByRole("button", { name: "Close" }).click();
    const ask = t.page.getByRole("dialog", { name: "Save 1 goal?" });
    await ask.getByRole("button", { name: "Save 1 goal" }).waitFor();
    await ask.getByRole("button", { name: "Discard" }).waitFor();
    await shot(t, "goals-leave");
    await ask.getByRole("button", { name: "Cancel" }).click();
    await foot(t, "Save").click();
    await t.page
      .locator(".layer-footer")
      .getByRole("alert")
      .getByText(asSaid("The league's goals are in."))
      .waitFor();
    await noOverflow(t, "goals refused");
    await shot(t, "goals-refused");
    await end(t);
  }

  // The league's goals are in: they only stand there. No goal of ours: no list at all. Offline: the same words, not to press.
  {
    const t = await start((g) => {
      g.result = score(2, 1, { source: "league", unofficial: false });
      g.nightGoals = nameGoals(g, [goal("p2", "p1", "p3"), goal("p1")], {
        from: "league",
        open: false,
      });
      g.goalRows[0].period = 1;
      g.goalRows[0].time = "12:04";
      g.goalRows[1].period = 3;
      g.goalRows[1].time = "01:43";
    });
    await show(t);
    assert.equal(await rows(t).getByRole("button").count(), 0);
    assert.equal(
      await wrap(t).getByRole("button", { name: "Name goals" }).count(),
      0,
    );
    await shot(t, "goals-league");
    await end(t);
  }
  {
    const t = await start(night(0, 4));
    await wrap(t).getByRole("button", { name: "Share the recap" }).waitFor();
    assert.equal(await block(t).count(), 0, "no goal of ours, no list");
    await end(t);
  }
  {
    const t = await start(night(2, 1));
    await show(t);
    await t.context.setOffline(true);
    const enter = wrap(t).getByRole("button", { name: "Name goals" });
    await t.page.waitForFunction(
      () =>
        [...document.querySelectorAll(".rally-wrap-up button")].find(
          (one) => one.textContent === "Name goals",
        )?.disabled,
    );
    assert.equal(await enter.isDisabled(), true);
    await shot(t, "goals-offline");
    await end(t);
  }

  // A full bench on the narrowest phone with the words at twice their size.
  if (size[0] === "phone") {
    const t = await open(
      ["narrow", 320, 700],
      over((g) => {
        const [one] = g.people;
        const names = g.people.map(({ name }) => name.split(" ")[1]);
        g.people = [
          ...g.people,
          ...Array.from({ length: 18 }, (_, at) => ({
            ...one,
            id: `x${at}`,
            discordId: `dx${at}`,
            name: `Kim ${names[at % 7]}`,
            number: at < 3 ? undefined : at < 6 ? "19" : String(40 + at),
          })),
        ];
        night(12, 0, [goal("p1", "x0")])(g);
      }),
    );
    await t.page.goto(`${url("/g1")}&tab=after`);
    await show(t);
    await wrap(t).getByRole("button", { name: "Name goals" }).click();
    await task(t, "Who scored?").waitFor();
    assert.equal(
      await t.page.locator(".rally-wrap-up__picks button").count(),
      25,
    );
    await noOverflow(t, "a full bench");
    await shot(t, "goals-bench");
    await t.page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await noOverflow(t, "a full bench in large words");
    await shot(t, "goals-bench-large");
    await end(t);
  }
}
