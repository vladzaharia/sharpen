import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { game, now, people } from "../gameday-fixture.mjs";
import {
  guildId,
  mockPlayer,
  setTextScale,
} from "../player-checks/fixture.mjs";
import {
  button,
  checkCue,
  chooseTour,
  coach,
  mockTours,
  offer,
  target,
} from "./harness.mjs";

const before = () =>
  game("g1", {
    startsAt: now + 3 * 3600,
    answers: people
      .slice(0, 4)
      .map(({ id }) => ({ personId: id, status: "in", at: now, version: 0 })),
    nudgeable: ["p5", "p6"],
  });
const final = () => game("g1", { startsAt: now - 7200, status: "final" });

/** A read-only captain's view. No Save, Nudge, attendance or bench action is allowed. */
async function mockRally(page, origin) {
  const club = { guildId, name: "Ice Owls", icon: null, context: "" };
  await mockPlayer(page, origin, {
    apps: [{ id: "gameday", route: "/apps/gameday", servers: [club] }],
    enabledModules: ["team"],
  });
  const state = { current: before(), writes: [], denied: false };
  const base = {
    now,
    guildId,
    csrf: "csrf",
    timeZone: "America/Los_Angeles",
    viewer: { discordId: "200000000000000001", personId: "p1" },
  };
  await page.route(`${origin}/api/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() !== "GET") {
      state.writes.push(url.pathname);
      return route.abort();
    }
    if (!url.pathname.startsWith("/api/gameday/")) return route.fallback();
    if (state.denied)
      return route.fulfill({
        status: 403,
        json: { code: "not-captain", error: "Captains and Alternates only" },
      });
    const match = state.current;
    const team = { id: "t1", name: "Blue Team", logo: null };
    const reply = (json) => route.fulfill({ json: { ...base, ...json } });
    switch (url.pathname.slice("/api/gameday/".length)) {
      case "today":
        return reply({
          teams: [team],
          games: match ? [match] : [],
          calledOff: [],
        });
      case "home": {
        const missing = match?.nudgeable ?? [];
        const next = match && {
          ...match,
          team,
          opponentLogo: null,
          standing: {
            in: match.answers.filter((a) => a.status === "in").length,
            noReply: missing.length,
            lineup: match.roster?.state ?? null,
            duties: 0,
            hasGoalie: true,
            nudge: {
              count: missing.length,
              people: people.filter(({ id }) => missing.includes(id)),
            },
          },
        };
        const later = next && next.startsAt > now + 86400;
        return reply({
          team,
          teams: [team],
          today: later ? null : next,
          upcoming: later ? [next] : [],
          played: [],
          calledOff: [],
          players: people.length,
          subs: 0,
          attention: [],
        });
      }
      case "game":
        assert.equal(url.searchParams.get("id"), match.id);
        return reply({ ...match, team, opponentLogo: null });
      case "bench/duties":
        return reply({ game: match.id, duties: [], eligible: [] });
      case "bench/events":
        return reply({ events: [], mayManage: true });
      case "bench/waitlist":
        return reply({ game: match.id, whoIsIn: { groups: [] } });
      default:
        return route.fulfill({ status: 404, json: { error: "Not found." } });
    }
  });
  return state;
}

export async function rally({
  browser,
  origin,
  output,
  width,
  height,
  scale = 100,
}) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  await fixtureMedia(page);
  const server = await mockRally(page, origin);
  const state = await mockTours(page, origin, [
    "rallyReplies",
    "rallyScore",
    "rallyRoll",
    "gameday-captain",
  ]);
  const shot = (id) =>
    page.screenshot({ path: `${output}/rally-${width}-${scale}-${id}.png` });
  const show = async (tab = "") => {
    const path = tab ? `/${server.current.id}` : "";
    await page.goto(
      `${origin}/apps/gameday${path}?guild=${guildId}&team=t1${tab ? `&tab=${tab}` : ""}`,
    );
    await setTextScale(page, scale);
  };
  const start = async (label) => {
    await offer(page)
      .getByRole("heading", { name: label, exact: true })
      .waitFor();
    assert.equal(await coach(page).count(), 0);
    assert.equal(
      await offer(page).evaluate((el) => el.contains(document.activeElement)),
      false,
    );
    await button(offer(page), "Start tour").click();
  };
  const uncovered = async (name) => {
    const node = target(page, name);
    assert.equal(
      await node.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.x + box.width / 2,
          box.y + box.height / 2,
        );
        return el.contains(hit);
      }),
      true,
      name,
    );
  };
  const cue = async (name, position) => {
    await checkCue(page, name, position);
    await shot(name);
  };
  const next = () => button(coach(page), "Next").click();
  const done = async () => {
    const saved = page.waitForRequest(
      (req) => req.method() === "POST" && req.postDataJSON().status === "done",
    );
    await button(coach(page), "Done").click();
    await saved;
    await coach(page).waitFor({ state: "detached" });
  };
  try {
    await show();
    await offer(page).waitFor();
    assert.deepEqual(state.writes, []);
    await shot("invite");
    await start("Check replies");
    await cue("gd-game-time", "1 of 3");
    await next();
    await cue("gd-reply-counts", "2 of 3");
    await next();
    await cue("gd-no-reply", "3 of 3");
    await done();
    assert.equal(state.progress.rallyReplies.status, "done");
    assert.equal(await target(page, "gd-no-reply").textContent(), "Nudge 2");

    // Neither the live board nor the dedicated list may interrupt roll call.
    server.current = game("g1", {
      attendance: [
        { personId: "p6", status: "here", version: 1, byId: "someone" },
      ],
    });
    for (const tab of ["roll", ""]) {
      const progress = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/tours" &&
          response.request().method() === "GET",
      );
      await show(tab);
      await target(page, "gd-roll-total").waitFor();
      await progress;
      assert.equal(await offer(page).count(), 0);
      const picker = await chooseTour(page);
      await button(picker, "Mark arrivals").click();
      await cue("gd-roll-total", "1 of 3");
      if (tab) await shot("roll-tab");
      await next();
      await cue("gd-roll-filter", "2 of 3");
      await uncovered("gd-roll-filter");
      await next();
      await cue("gd-roll-status", "3 of 3");
      await uncovered("gd-roll-status");
      if (tab) await shot("mark-tab");
      assert.equal(
        await target(page, "gd-roll-status").getAttribute("aria-label"),
        "#7 Sam Ortiz: not marked. Mark here",
      );
      await done();
      await uncovered("gd-roll-status");
      assert.equal(
        await target(page, "gd-roll-filter").getAttribute("aria-pressed"),
        "false",
      );
      assert.equal(
        await target(page, "gd-roll-total").textContent(),
        "1 of 6 here",
      );
    }
    assert.equal(state.progress.rallyRoll.status, "done");
    assert.deepEqual(
      state.writes
        .filter((w) => w.tour === "rallyRoll" && w.status === "done")
        .map((w) => w.step),
      [2, 5],
    );

    server.current = final();
    await show("after");
    await start("Enter the result");
    await cue("gd-enter-score", "1 of 3");
    await button(coach(page), "Focus").click();
    const enter = target(page, "gd-enter-score");
    assert.equal(
      await enter.evaluate((el) => el === document.activeElement),
      true,
    );
    const sheet = page.getByRole("dialog", {
      name: "Enter result",
      exact: true,
    });
    assert.equal(await sheet.count(), 0);
    await page.keyboard.press("Enter");
    await cue("gd-score-fields", "2 of 3");
    assert.equal(await sheet.locator(".coach").count(), 1);
    const ours = sheet.getByLabel("Blue Team", { exact: true });
    await ours.fill("3");
    await next();
    await cue("gd-score-decision", "3 of 3");
    await button(coach(page), "Back").click();
    await checkCue(page, "gd-score-fields", "2 of 3");
    await next();
    await checkCue(page, "gd-score-decision", "3 of 3");
    await done();
    assert.equal(await ours.inputValue(), "3");
    assert.equal(
      await sheet.getByLabel("Wolves", { exact: true }).inputValue(),
      "",
    );
    assert.equal(await sheet.getByLabel("Ended in").inputValue(), "REG");
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    assert.equal(state.progress.rallyScore.status, "done");

    if (width === 390) {
      server.current = game("g2", { startsAt: now + 172800, nudgeable: [] });
      await show();
      await chooseTour(page, "Check replies");
      await checkCue(page, "gd-game-time", "1 of 2");
      await next();
      await checkCue(page, "gd-reply-counts", "2 of 2");
      await shot("next-game");
      await page.keyboard.press("Escape");
      await coach(page).waitFor({ state: "detached" });

      server.current = {
        ...final(),
        result: {
          source: "league",
          goalsFor: 3,
          goalsAgainst: 2,
          words: "3–2",
          decidedIn: "REG",
        },
      };
      await show("after");
      await chooseTour(page, "Enter the result");
      await cue("gd-saved-score");
      assert.equal(await target(page, "gd-enter-score").count(), 0);
      await done();
    }
    assert.ok(
      [...state.reads, ...state.writes].every(
        (r) => r.surface === "gameday" && r.team === "t1",
      ),
    );
    assert.deepEqual(server.writes, []);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
