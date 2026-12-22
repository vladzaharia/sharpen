import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import {
  actionDone,
  assertDuty,
  game,
  guildId,
  lateShown,
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  settle,
  sharpeningPayload,
} from "./fixture.mjs";

const widths = [390, 820, 1440];
const heights = { 390: 844, 820: 1180, 1440: 900 };
const HOUR = 3600;
const DAY = 86400;

const row = (id, name, numeral, position, o = {}) => ({
  personId: id,
  numeral,
  name,
  position,
  sub: false,
  late: false,
  leavesEarly: false,
  ...o,
});

const people = {
  goalie: [],
  C: [
    row("p1", "Kim Lee", "19", "C", { duties: ["beer"] }),
    row("p2", "Sam Ortiz", "9", "C"),
    row("p3", "Ann Wu", "14", "C", { late: true }),
  ],
  W: [
    row("p4", "Bob Ray", "22", "W"),
    row("p5", "Pip Fox", "7", "W", { duties: ["pucks"] }),
    row("p6", "Joe Kane", "88", "W"),
    row("p7", "Lu Park", "5", "W"),
  ],
  D: [
    row("p8", "Tom Hale", "4", "D"),
    row("p9", "Ivy Ross", "27", "D", { sub: true }),
    row("p10", "Max Dunn", "3", "D"),
    row("p11", "Nia Cole", "44", "D"),
  ],
};

function who(o = {}) {
  return {
    header: { skaters: { in: 11, max: 15 }, goalies: 0 },
    groups: [
      { key: "goalies", rows: [] },
      { key: "C", rows: people.C },
      { key: "W", rows: people.W },
      { key: "D", rows: people.D },
      {
        key: "waitlist",
        rows: [
          row("p12", "Gus Dale", "27", "D", { place: 1 }),
          row("p13", "Ray Voss", "71", "W", { place: 2 }),
        ],
      },
      {
        key: "maybe",
        rows: [
          row("p14", "Max Pell", "35", "G"),
          row("p15", "Lee Moss", "12", "W"),
        ],
      },
      {
        key: "none",
        rows: [
          row("p16", "Cy Dorn", "60", "C"),
          row("p17", "Al Fry", "41", "D"),
        ],
      },
      {
        key: "out",
        rows: [
          row("p18", "Dee Hart", "31", "W"),
          row("p19", "Rob Lund", "3", "D"),
        ],
      },
    ],
    gap: { maybe: "p14", maybeName: "Max Pell" },
    duties: [],
    viewerIsSub: false,
    ...o,
  };
}

const hero = (stage, g, extra = {}) => ({
  stage,
  game: g,
  counts: {
    skaters: { in: 11, max: 15 },
    goalies: { in: 0, max: 2 },
    waitlist: { skaters: 2, goalies: 0 },
  },
  lockerRoom: null,
  jersey: null,
  until: null,
  ...extra,
});

export function payload(name, now) {
  const dayGame = (o = {}) =>
    game("g1", now, {
      startsAt: now + 2 * DAY,
      endsAt: now + 2 * DAY + HOUR,
      place: "<:rink:123> Iceplex Rink 2 · Locker room 3",
      opponentTeamLogo: "/team-logos/hogs.png",
      ...o,
    });
  const base = (g, stage, o = {}) => ({
    now,
    game: g,
    hero: hero(stage, g),
    whoIsIn: who(),
    duties: [
      {
        duty: "beer",
        personId: "p1",
        holder: "Kim Lee",
        mine: true,
        mayPass: true,
      },
    ],
    sharpening: {
      sessionId: "s1",
      gameId: "g1",
      description: "Before puck drop",
      startsAt: now + 2 * DAY - HOUR,
      free: 2,
      hollow: null,
      expiresAt: now + DAY,
    },
    statsFor: null,
    ask: null,
    runningLate: false,
    lockerRoom: "Locker room 3",
    jersey: "dark",
    played: null,
    lineup: null,
    rink: "Iceplex Rink 2",
    opponent: null,
    gameDay: true,
    ...o,
  });
  switch (name) {
    case "opponent": {
      const line = (name, games, goals, assists) => ({
        name,
        games,
        goals,
        assists,
        points: goals + assists,
      });
      return base(dayGame(), "week", {
        opponent: {
          name: "Ice Hogs",
          skaters: [
            line("Dmitri Volkov-Standish", 12, 9, 11),
            line("Cal Brandt", 10, 7, 6),
            line("Ed Moss", 12, 7, 4),
            line("Jo Pike", 3, 0, 1),
          ],
        },
      });
    }
    case "upcoming": {
      const g = dayGame();
      return base(g, "week");
    }
    case "full": {
      const g = dayGame();
      return base(g, "week", {
        whoIsIn: who({
          header: { skaters: { in: 15, max: 15 }, goalies: 1 },
          gap: null,
        }),
        hero: hero("week", g, {
          counts: {
            skaters: { in: 15, max: 15 },
            goalies: { in: 1, max: 2 },
            waitlist: { skaters: 2, goalies: 0 },
          },
        }),
      });
    }
    case "day": {
      const g = dayGame({
        startsAt: now + 3 * HOUR + 45 * 60,
        endsAt: now + 4 * HOUR + 45 * 60,
        spot: "Line 2, left wing",
      });
      return base(g, "day", { runningLate: true, gameDay: true });
    }
    case "lineup": {
      const g = dayGame({ spot: "Line 2, left wing" });
      const slot = (personId, name, numeral, position, mine = false) => ({
        personId,
        name,
        numeral,
        position,
        mine,
      });
      return base(g, "week", {
        whoIsIn: who({
          header: { skaters: { in: 15, max: 15 }, goalies: 1 },
          gap: null,
        }),
        lineup: {
          goalies: [slot("p14", "Max Pell", "35", "G")],
          lines: [
            {
              label: "L1",
              slots: [
                slot("p5", "Pip Fox", "7", "W"),
                slot("p3", "Ann Wu", "14", "C"),
                slot("p4", "Bob Ray", "22", "W"),
              ],
            },
            {
              label: "L2",
              slots: [
                slot("p1", "Kim Lee", "19", "W", true),
                slot("p2", "Sam Ortiz", "9", "C"),
                slot("p6", "Joe Kane", "88", "W"),
              ],
            },
            {
              label: "D1",
              slots: [
                slot("p8", "Tom Hale", "4", "D"),
                slot("p9", "Ivy Ross", "27", "D"),
              ],
            },
          ],
        },
      });
    }
    case "clash": {
      const g = dayGame({
        clash: true,
        clashWith: {
          id: "g9",
          name: "Owls vs Pucks",
          startsAt: now + 2 * DAY + HOUR,
          out: "Out vs Pucks",
        },
      });
      return base(g, "week");
    }
    case "waitlist": {
      const g = dayGame({
        mine: {
          status: "in",
          late: false,
          leavesEarly: false,
          note: "",
          away: false,
          version: 1,
        },
        waitlist: { place: 2, seat: "skater" },
      });
      return base(g, "week", { duties: [] });
    }
    case "moved": {
      const g = dayGame({
        previousStartsAt: now + 2 * DAY - 2 * HOUR,
        reconfirm: true,
      });
      return base(g, "week");
    }
    case "cancelled": {
      const g = dayGame({ state: "cancelled" });
      return base(g, "week", { sharpening: null, duties: [] });
    }
    case "sub": {
      const g = dayGame({ mine: null, teamId: "t2", teamName: "Owls" });
      return base(g, "week", {
        hero: hero("week", g, {
          counts: {
            skaters: { in: 15, max: 15 },
            goalies: { in: 1, max: 2 },
            waitlist: { skaters: 0, goalies: 0 },
          },
        }),
        whoIsIn: who({
          groups: [],
          gap: null,
          viewerIsSub: true,
          header: { skaters: { in: 15, max: 15 }, goalies: 1 },
        }),
        duties: [],
        sharpening: null,
        ask: {
          askId: "ask-1",
          game: g,
          seat: "skater",
          position: "Wing",
          until: g.startsAt - 1800,
          closesAt: g.startsAt - 1800,
          turnEnded: false,
        },
      });
    }
    case "pending":
    case "practiced": {
      const data = payload(name === "pending" ? "started" : "practice", now);
      Object.assign(data.game, {
        startsAt: now - 2 * HOUR,
        endsAt: now - HOUR,
        state: "started",
      });
      data.hero.stage = "started";
      data.sharpening = null;
      return data;
    }
    case "scoreless": {
      const data = payload("scoreOnly", now);
      Object.assign(data.game.result, {
        goalsFor: 0,
        goalsAgainst: 0,
        score: "Tied 0–0",
        mvp: null,
        mvpPersonId: null,
        mvpNumeral: null,
      });
      return data;
    }
    case "numbered": {
      const data = payload("published", now);
      data.opponent = null;
      const { lines } = data.lineup;
      data.lineup.lines = lines.slice(0, 2).map((line, i) => ({
        label: line.label,
        slots: [...line.slots, ...lines[i + 2].slots].map((player, j) => ({
          ...player,
          slot: `L${i + 1}S${j + 1}`,
          position: null,
        })),
      }));
      data.game.spot = "You're on Line 2";
      data.hero.lineup.slot = "L2S1";
      data.hero.lineup.mates = data.lineup.lines[1].slots.filter(
        (p) => !p.mine,
      );
      return data;
    }
    case "published": {
      const data = payload("lineup", now);
      data.opponent = payload("opponent", now).opponent;
      const positions = {
        p1: "L2W1",
        p2: "L2C",
        p3: "L1C",
        p4: "L1W2",
        p5: "L1W1",
        p6: "L2W2",
        p8: "P1L",
        p9: "P1R",
        p10: "P2L",
        p11: "P2R",
        p14: "G1",
      };
      const { lines, goalies } = data.lineup;
      lines.push({
        label: "D2",
        slots: people.D.slice(2).map((player) => ({ ...player, mine: false })),
      });
      for (const slot of [...goalies, ...lines.flatMap((line) => line.slots)])
        slot.slot = positions[slot.personId];
      data.game.startsAt = now + 45 * 60;
      data.game.endsAt = data.game.startsAt + HOUR;
      data.sharpening.startsAt = data.game.startsAt - 1800;
      data.sharpening.expiresAt = data.sharpening.startsAt;
      data.runningLate = true;
      data.hero.stage = "day";
      data.hero.lineup = {
        slot: "L2W1",
        label: "L2",
        mates: lines[1].slots.filter((slot) => !slot.mine),
        goalie: goalies[0],
      };
      data.hero.counts.skaters.max = 11;
      data.hero.counts.goalies.in = 1;
      data.whoIsIn.header.skaters = { in: 11, max: 11 };
      data.whoIsIn.groups.find((g) => g.key === "goalies").rows = [
        row("p14", "Max Pell", "35", "G"),
      ];
      data.whoIsIn.groups.find((g) => g.key === "maybe").rows.shift();
      data.whoIsIn.groups.find((g) => g.key === "C").rows = people.C.map((p) =>
        p.late ? { ...p, lateMinutes: 15 } : p,
      );
      return data;
    }
    case "practice":
      return base(
        dayGame({ kind: "practice", opponent: "", opponentTeamLogo: null }),
        "week",
      );
    case "postponed":
      return base(dayGame({ state: "postponed" }), "week", {
        sharpening: null,
        duties: [],
      });
    case "started": {
      const data = payload("published", now);
      data.game.state = "started";
      data.game.startsAt = now - 15 * 60;
      data.game.endsAt = now + 45 * 60;
      data.hero.stage = "started";
      data.sharpening = null;
      return data;
    }
    case "guest": {
      const data = payload("sub", now);
      data.ask = null;
      data.game.guest = { state: "accepted", seat: "skater", position: "Wing" };
      data.game.spot = "Line 2, left wing";
      return data;
    }
    case "goalie": {
      const data = payload("final", now);
      const winger = data.played.skaters.find(
        (player) => player.personId === "p1",
      );
      Object.assign(winger, { personId: "p20", name: "Jo Park" });
      delete winger.pim;
      for (const goal of data.played.goalRows) {
        if (goal.mine) {
          goal.scorer = winger.name;
          delete goal.mine;
        }
        goal.assists = goal.assists.map((name) =>
          name === "Kim Lee" ? winger.name : name,
        );
      }
      data.played.goals = data.played.goals.map((goal) =>
        goal.replace("Kim", "Jo"),
      );
      Object.assign(data.played.goalies[0], {
        name: "Kim Lee",
        numeral: "00",
        personId: "p1",
      });
      data.game.myLine = {
        goalie: true,
        saves: 31,
        goalsAgainst: 3,
        goals: 0,
        assists: 0,
        points: 0,
        pim: 0,
      };
      Object.assign(data.game.result, {
        mvp: "Kim Lee",
        mvpPersonId: "p1",
        mvpNumeral: "00",
      });
      return data;
    }
    case "overtime": {
      const data = payload("final", now);
      Object.assign(data.game.result, {
        decidedIn: "OT",
        unofficial: true,
        goalsAgainst: 4,
        score: "Won 5–4 in overtime",
      });
      Object.assign(data.played.goalRows.at(-1), {
        period: null,
        overtime: true,
        time: "1:03",
      });
      return data;
    }
    case "forfeit": {
      const data = payload("scoreOnly", now);
      Object.assign(data.game.result, {
        forfeit: true,
        goalsFor: 0,
        goalsAgainst: 1,
        score: "Lost 0–1 by forfeit",
        mvp: null,
        mvpPersonId: null,
        mvpNumeral: null,
      });
      return data;
    }
    case "unscored": {
      const data = payload("final", now);
      data.game.result = null;
      data.played = null;
      return data;
    }
    case "scoreOnly": {
      const data = payload("final", now);
      return { ...data, played: { skaters: [], goalies: [], goals: [] } };
    }
    case "final": {
      const g = game("g1", now, {
        startsAt: now - 20 * HOUR,
        endsAt: now - 19 * HOUR,
        state: "final",
        place: "Iceplex Rink 2",
        result: {
          score: "Won 5–3",
          unofficial: false,
          goalsFor: 5,
          goalsAgainst: 3,
          mvp: "Sam Ortiz",
          mvpPersonId: "p2",
          mvpNumeral: "9",
        },
      });
      return base(g, "final", {
        hero: { ...hero("final", g), counts: null },
        sharpening: null,
        duties: [],
        lockerRoom: null,
        jersey: null,
        statsFor: "g1",
        played: {
          goalies: [
            {
              personId: "p14",
              name: "Max Pell",
              numeral: "35",
              position: "G",
              saves: 31,
              savePct: ".912",
            },
          ],
          skaters: [
            {
              personId: "p2",
              name: "Sam Ortiz",
              numeral: "9",
              position: "C",
              g: 2,
              a: 1,
              p: 3,
            },
            {
              personId: "p1",
              name: "Kim Lee",
              numeral: "19",
              position: "W",
              g: 1,
              a: 2,
              p: 3,
              pim: 2,
            },
            {
              personId: "p4",
              name: "Bob Ray",
              numeral: "22",
              position: "W",
              g: 1,
              a: 0,
              p: 1,
            },
            {
              personId: "p21",
              name: "Ari Spark",
              numeral: "0",
              position: "W",
              g: 1,
              a: 0,
              p: 1,
            },
            {
              personId: "p8",
              name: "Tom Hale",
              numeral: "4",
              position: "D",
              g: 0,
              a: 0,
              p: 0,
            },
          ],
          goals: [
            "1st 4:12 Kim (Sam)",
            "1st 14:40 Sam",
            "2nd 8:30 Sam (Kim)",
            "3rd 9:18 Bob",
            "3rd 17:02 Ari (Kim)",
          ],
          goalRows: [
            {
              period: 1,
              time: "4:12",
              scorer: "Kim Lee",
              numeral: "19",
              mine: true,
              assists: ["Sam Ortiz"],
            },
            {
              period: 1,
              time: "14:40",
              scorer: "Sam Ortiz",
              numeral: "9",
              assists: [],
            },
            {
              period: 2,
              time: "8:30",
              scorer: "Sam Ortiz",
              numeral: "9",
              assists: ["Kim Lee"],
            },
            {
              period: 3,
              time: "9:18",
              scorer: "Bob Ray",
              numeral: "22",
              assists: [],
            },
            {
              period: 3,
              time: "17:02",
              scorer: "Ari Spark",
              numeral: "0",
              assists: ["Kim Lee"],
            },
          ],
        },
      });
    }
    default:
      throw new Error(name);
  }
}

async function open(browser, origin, width, scenario, extra = {}) {
  const context = await browser.newContext({
    viewport: { width, height: heights[width] },
  });
  const page = await context.newPage();
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, {});
  state.game = scenario;
  state.sharpening ??= sharpeningPayload(state.now);
  Object.assign(state, extra);
  // Registered last, so it answers before the shared mock.
  await page.route(`${origin}/api/player/games/*`, async (route) => {
    if (state.slowGame) await new Promise((r) => setTimeout(r, state.slowGame));
    if (state.gameFail)
      return route.fulfill({
        status: 500,
        json: { error: "Couldn’t load that." },
      });
    const next = payload(state.game, state.now);
    const note = state.actions.findLast(
      (a) => a.action === "note" && a.gameId === next.game.id,
    );
    if (note && next.game.mine) next.game.mine.note = note.note;
    return route.fulfill({
      json: lateShown(state, {
        csrf: "csrf",
        guildId,
        ...next,
      }),
    });
  });
  return { page, state, context };
}

const secondsIn = (text) =>
  text
    .match(/(\d+(?::\d\d)+)/)[1]
    .split(":")
    .reduce((total, part) => total * 60 + Number(part), 0);

/** The countdown ticks: read it, then wait on the text changing to a smaller reading. */
async function assertCountdownRuns(page, label) {
  const line = page.locator(".player-until", { hasText: "Puck drop in" });
  const before = secondsIn(await line.textContent());
  assert.ok(before > 0, `${label}: countdown starts above zero`);
  await page.waitForFunction(
    ({ before }) => {
      const text = document.querySelector(".player-until")?.textContent ?? "";
      const match = text.match(/(\d+(?::\d\d)+)/);
      return (
        match !== null &&
        match[1].split(":").reduce((t, p) => t * 60 + Number(p), 0) < before
      );
    },
    { before },
  );
}

/** A device clock hours off the server's: the countdown follows the server's instant, so it still reads about 3:45. */
async function assertOffsetCountdown(openPage, label) {
  for (const hours of [3, -5]) {
    const { page, context } = await openPage(hours * 3600 * 1000);
    const left = secondsIn(
      await page
        .locator(".player-until", { hasText: "Puck drop in" })
        .textContent(),
    );
    assert.ok(
      left > 3 * 3600 + 40 * 60 && left <= 3 * 3600 + 45 * 60,
      `${label}: device ${hours}h off, countdown read ${left}s`,
    );
    await context.close();
  }
}

const noOverflow = async (page, label) =>
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    `${label}: wider than the viewport`,
  );

async function clearToasts(page) {
  await page.evaluate(() => {
    for (const title of document.querySelectorAll(".toast-title"))
      title.closest("[data-base-ui-portal]")?.remove();
  });
}

const url = (origin) => playerUrl(origin, "/games/g1");

async function assertRink(browser, origin, output) {
  const { page, context, state } = await open(
    browser,
    origin,
    390,
    "published",
  );
  await page.goto(url(origin));
  const lineup = page.getByLabel("Lineup", { exact: true });
  const line = (n) =>
    lineup.getByRole("button", { name: `Line ${n}`, exact: true });
  const full = page.getByRole("button", { name: "Full lineup" });
  await line(2).waitFor();
  assert.equal(await line(2).getAttribute("aria-pressed"), "true");
  await lineup.locator(".tactical-rink").getByText("Kim Lee").waitFor();
  assert.equal(await lineup.getByText("Ann Wu").count(), 0);
  await line(1).click();
  await lineup.getByText("15 minutes late").waitFor();
  const selectedLine = page.url();
  assert.equal(new URL(selectedLine).searchParams.get("line"), "1");
  await full.focus();
  await page.keyboard.press("Enter");
  const details = page.getByRole("dialog", { name: "Full lineup" });
  await details.waitFor();
  const lineupUrl = page.url();
  assert.equal(new URL(lineupUrl).searchParams.get("detail"), "lineup");
  await page.goBack();
  await details.waitFor({ state: "hidden" });
  assert.equal(page.url(), selectedLine);
  await page.goForward();
  await details.waitFor();
  assert.equal(page.url(), lineupUrl);
  assert.deepEqual(await details.locator("h3").allTextContents(), [
    "Goalie",
    "Line 1",
    "Line 2You",
    "Pair 1",
    "Pair 2",
  ]);
  const kim = details.getByRole("link", { name: /Kim Lee/ });
  assert.match(await kim.textContent(), /Left wing/);
  await settle(page);
  await page.screenshot({ path: `${output}/game-full-lineup.png` });
  await page.keyboard.press("Escape");
  await details.waitFor({ state: "hidden" });
  await settle(page);
  assert.ok(await full.evaluate((el) => el === document.activeElement));
  const replies = page.getByRole("button", { name: "All replies" });
  await replies.click();
  const attendance = page.getByRole("dialog", { name: "All replies" });
  await attendance.waitFor();
  assert.equal(new URL(page.url()).searchParams.get("detail"), "replies");
  for (const name of [
    "Max Pell",
    "Sam Ortiz",
    "Kim Lee",
    "Tom Hale",
    "Lee Moss",
    "Cy Dorn",
    "Gus Dale",
  ]) {
    assert.equal(
      await attendance.getByRole("link", { name: new RegExp(name) }).count(),
      1,
      name,
    );
  }
  await attendance.getByRole("button", { name: /Out 2/ }).click();
  await attendance.getByRole("link", { name: /Rob Lund/ }).waitFor();
  await page.keyboard.press("Escape");
  await attendance.waitFor({ state: "hidden" });
  await settle(page);
  assert.ok(await replies.evaluate((el) => el === document.activeElement));
  // A publication arriving at puck drop may change an assignment, never the reader's chosen line.
  state.game = "started";
  const refreshed = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/player/games/g1",
  );
  await page.clock.fastForward(21_000);
  await refreshed;
  await page.getByText("In progress", { exact: true }).waitFor();
  assert.equal(await line(1).getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator(".player-answer,.player-late").count(), 0);
  assert.equal(
    await page.getByRole("button", { name: "Can't do it" }).count(),
    0,
  );
  await context.close();
}

async function assertReports(browser, origin, output) {
  const { page, context, state } = await open(browser, origin, 390, "goalie");
  const visit = async (scenario) => {
    state.game = scenario;
    await page.goto(url(origin), { waitUntil: "domcontentloaded" });
    await page.locator(".pgame").waitFor();
    await settle(page);
    await noOverflow(page, scenario);
  };
  await visit("goalie");
  assert.deepEqual(await page.locator(".pgame-own dt").allTextContents(), [
    "Saves",
    "Sv%",
    "GA",
  ]);
  assert.deepEqual(await page.locator(".pgame-own dd").allTextContents(), [
    "31",
    ".912",
    "3",
  ]);
  assert.equal(
    await page.locator(".pgame-own .jersey-disc").textContent(),
    "00",
  );
  assert.equal(await page.locator(".pgame-award").count(), 1);
  assert.equal(
    await page
      .locator(".goal-timeline .jersey-disc--me,.pgame-table .jersey-disc--me")
      .count(),
    0,
  );
  assert.equal(
    await page.locator(".pgame-award .jersey-disc--me").textContent(),
    "00",
  );
  assert.equal(
    await page.locator(".goal-timeline .jersey-disc").last().textContent(),
    "0",
  );
  await page.getByText("Goalie · MVP").waitFor();
  for (const [scenario, word] of [
    ["overtime", "Won in overtime"],
    ["forfeit", "Lost by forfeit"],
    ["unscored", "No score reported"],
    ["scoreless", "Tied"],
    ["pending", "Awaiting result"],
    ["practice", "practice"],
    ["practiced", "Ended"],
    ["postponed", "Postponed"],
  ]) {
    await visit(scenario);
    const hero = page.locator(".game-hero");
    assert.ok(
      (await hero.textContent()).includes(word),
      `${scenario} ${await hero.textContent()}`,
    );
    if (scenario === "overtime") {
      await hero.getByText("Unofficial").waitFor();
      assert.equal(
        await page.locator(".goal-timeline__period").last().textContent(),
        "OT",
      );
    } else if (scenario === "scoreless") {
      await page.getByRole("img", { name: "0 to 0" }).waitFor();
    } else if (scenario === "unscored" || scenario === "postponed") {
      assert.equal(
        await page
          .locator(".pgame-own, .pgame-replies, .pgame-published, .pgame-mine")
          .count(),
        0,
      );
    }
    if (scenario !== "practice")
      assert.equal(
        await page.locator(".player-answer,.player-late").count(),
        0,
      );
  }
  await visit("guest");
  await page.getByText("Subbing").waitFor();
  assert.match(
    await page.locator(".player-guest").textContent(),
    /Line 2, left wing/,
  );
  assert.equal(
    await page.getByRole("button", { name: "All replies" }).count(),
    0,
  );
  assert.deepEqual(await page.locator(".pgame-replies dt").allTextContents(), [
    "Skaters",
    "Goalies",
  ]);
  assert.deepEqual(await page.locator(".pgame-replies dd").allTextContents(), [
    "15",
    "1",
  ]);
  assert.equal(
    await page
      .locator(
        ".pgame-mine, .player-duties, .pgame-published, .pgame-opponent, .pgame-own",
      )
      .count(),
    0,
  );
  const guestLinks = page.locator(".pgame a");
  assert.deepEqual(await guestLinks.allTextContents(), ["Rink guide"]);
  const guide = new URL(await guestLinks.getAttribute("href"), origin);
  assert.equal(guide.pathname, new URL(url(origin)).pathname);
  assert.equal(guide.searchParams.get("tab"), "rink");
  assert.equal(
    await page.getByRole("button", { name: /^(Share|Update) room$/ }).count(),
    0,
  );
  assert.equal(await page.locator(".pgame-return").count(), 0);
  await page.screenshot({ path: `${output}/game-guest.png` });
  await context.close();
}

async function checkOfferExpiry(browser, origin) {
  const { context, page, state } = await open(browser, origin, 390, "upcoming");
  try {
    await context.clock.install({ time: state.now * 1000 });
    const game = payload("upcoming", state.now);
    game.sharpening.expiresAt = state.now + 120;
    await page.route(`${origin}/api/player/games/*`, (route) =>
      route.fulfill({
        json: { ...game, now: state.now, csrf: "csrf", guildId },
      }),
    );
    await page.goto(url(origin));
    const list = page.getByRole("list", { name: "Sharpening" });
    await list.getByRole("button", { name: "Reserve" }).waitFor();
    state.now += 121;
    await context.clock.fastForward(121_000);
    await list.waitFor({ state: "detached" });
    assert.deepEqual(state.actions, []);
  } finally {
    await context.close();
  }
}

export default async function ({ browser, origin, output }) {
  await checkOfferExpiry(browser, origin);
  await assertRink(browser, origin, output);
  await assertReports(browser, origin, output);
  // A withdrawn goalie leaves the other published lines in place.
  {
    const { page, context } = await open(browser, origin, 390, "lineup");
    const game = payload("lineup", PINNED_NOW);
    game.lineup.goalies = [];
    game.whoIsIn = who();
    await page.route(`${origin}/api/player/games/*`, (route) =>
      route.fulfill({ json: { ...game, csrf: "csrf", guildId } }),
    );
    await page.goto(url(origin));
    await page.getByLabel("Lineup").waitFor();
    const gap = page.getByText("No goalie", { exact: true });
    assert.equal(await gap.count(), 1);
    await gap.scrollIntoViewIfNeeded();
    await settle(page);
    await page.screenshot({ path: `${output}/game-goalie-out.png` });
    assert.equal(
      await page.getByLabel("Lineup").getByText("Kim Lee").count(),
      1,
    );
    await context.close();
  }
  const states = [
    "upcoming",
    "opponent",
    "full",
    "day",
    "late",
    "waitlist",
    "moved",
    "clash",
    "cancelled",
    "sub",
    "lineup",
    "published",
    "numbered",
    "final",
    "goalie",
    "loading",
    "failure",
  ];
  for (const width of widths)
    for (const name of states) {
      const scenario = ["loading", "failure"].includes(name)
        ? "upcoming"
        : name === "late"
          ? "day"
          : name;
      const { page, context } = await open(browser, origin, width, scenario, {
        slowGame: name === "loading" ? 4000 : 0,
        gameFail: name === "failure",
        ...(name === "late" ? { late: { g1: { at: 0, minutes: 30 } } } : {}),
      });
      await page.goto(url(origin), { waitUntil: "domcontentloaded" });
      if (name === "loading") await page.locator(".player-loading").waitFor();
      else if (name === "failure")
        await page.getByRole("button", { name: /try again|retry/i }).waitFor();
      else await page.locator(".pgame").waitFor();
      await settle(page);
      await noOverflow(page, `game ${name} ${width}`);
      if (name === "numbered") {
        const lineup = page.getByLabel("Lineup", { exact: true });
        await lineup.getByRole("heading", { name: /Line 2/ }).waitFor();
        assert.equal(await lineup.locator(".tactical-rink").count(), 0);
        assert.equal(await lineup.locator(".pgame-lineup__slot").count(), 11);
        assert.doesNotMatch(
          await lineup.textContent(),
          /wing|center|defense|L2S1|\bX\b/i,
        );
        await page.getByText("You're on Line 2", { exact: true }).waitFor();
        await lineup.evaluate((node) =>
          node.scrollIntoView({ block: "start" }),
        );
        await settle(page);
      }
      // The opponent's published lines: one panel under the team's name, best first; no section without them.
      const lines = page.locator(".pgame-opponent");
      if (name === "opponent" || name === "published") {
        assert.equal(await lines.count(), 1, `opponent ${width}: one section`);
        assert.equal(
          await lines
            .getByRole("heading", { name: "Ice Hogs leaders" })
            .count(),
          1,
          `opponent ${width}: heading`,
        );
        assert.deepEqual(
          await lines
            .getByRole("table", { name: "Opponent scoring leaders" })
            .locator("tbody th")
            .allTextContents(),
          ["Dmitri Volkov-Standish", "Cal Brandt", "Ed Moss", "Jo Pike"],
          `opponent ${width}: order`,
        );
        assert.deepEqual(
          await lines
            .locator("tbody tr")
            .first()
            .locator("td")
            .allTextContents(),
          ["12", "9", "11", "20"],
          `opponent ${width}: figures`,
        );
        assert.deepEqual(
          await lines
            .locator("tbody tr")
            .first()
            .getByRole("cell")
            .evaluateAll((els) =>
              els.map((el) => el.getAttribute("aria-label")),
            ),
          ["12 games", "9 goals", "11 assists", "20 points"],
          `opponent ${width}: figure names`,
        );
        await noOverflow(page, `opponent ${width}`);
        if (name === "opponent") await lines.scrollIntoViewIfNeeded();
        if (name === "opponent")
          await page.screenshot({
            path: `${output}/game-opponent-panel-${width}.png`,
          });
      } else {
        assert.equal(await lines.count(), 0, `${name} ${width}: no section`);
      }
      await page.screenshot({
        path: `${output}/game-${name}-${width}.png`,
        fullPage: true,
      });
      if (name === "late") {
        await page.getByRole("button", { name: "30+ minutes late" }).click();
        await page
          .getByRole("dialog")
          .getByRole("button", { name: "On time" })
          .waitFor();
        await settle(page);
        await page.screenshot({
          path: `${output}/game-late-sheet-${width}.png`,
        });
      }
      await context.close();
    }

  // Writes, from the phone.
  const { page, state, context } = await open(browser, origin, 390, "day");
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url(origin), { waitUntil: "domcontentloaded" });
  await page.locator(".pgame").waitFor();
  await page.getByText(/Puck drop in \d+:\d\d/).waitFor();
  // The timer icon is 1rem square, as on Home.
  const timer = await page
    .locator(".player-until > svg")
    .evaluate(
      (node) =>
        getComputedStyle(node).width ===
        `${parseFloat(getComputedStyle(document.documentElement).fontSize)}px`,
    );
  assert.equal(timer, true, "game: timer icon is 1rem");
  await assertCountdownRuns(page, "game");
  await assertOffsetCountdown(async (shift) => {
    const opened = await open(browser, origin, 390, "day");
    await opened.context.clock.setSystemTime(PINNED_NOW * 1000 + shift);
    await opened.page.goto(url(origin), { waitUntil: "domcontentloaded" });
    await opened.page.locator(".player-until").first().waitFor();
    return opened;
  }, "game");
  await page.getByText("Locker room 3").first().waitFor();
  await page.getByText("Line 2, left wing").waitFor();
  // The shell carries the Game Day link; the page adds none of its own.
  assert.equal(
    await page.locator(".pgame").getByRole("link", { name: "Rally" }).count(),
    0,
  );
  await page.locator("header").getByRole("link", { name: "Rally" }).waitFor();
  await page.getByText("No goalie").waitFor();

  const answerColor = async (status) => {
    const current = page.locator(
      `.pgame-mine [data-on]:has(input[value="${status}"])`,
    );
    await current.waitFor();
    // The thumb under the words has the color. It fades in.
    await page.waitForFunction((status) => {
      const fill = document.querySelector(".pgame-mine .ui-slab__thumb > i");
      const sample = document.createElement("span");
      sample.style.color =
        status === "out" ? "var(--snow)" : `var(--answer-${status})`;
      fill.append(sample);
      const matches =
        getComputedStyle(fill).backgroundColor ===
        getComputedStyle(sample).color;
      sample.remove();
      return matches;
    }, status);
  };
  await answerColor("in");
  // Answer: version rides along.
  await page.locator(".pgame-mine").getByText("Maybe", { exact: true }).click();
  await page
    .locator(".pgame-mine")
    .getByText(/^Maybe for \w+\.$/)
    .waitFor();
  assert.equal(await page.getByText(/^Maybe for \w+\.$/).count(), 1);
  await answerColor("maybe");
  const answered = state.actions.at(-1);
  assert.equal(answered.action, "answer");
  assert.equal(answered.status, "maybe");
  assert.equal(answered.expectedVersion, 1);
  assert.match(answered.requestId, /^[0-9a-f-]{36}$/);

  state.refuse = "changed";
  await page.locator(".pgame-mine").getByText("Out", { exact: true }).click();
  await page.getByText("Answers changed.").first().waitFor();

  state.refuse = "confirm";
  await page.locator(".pgame-mine").getByText("Out", { exact: true }).click();
  await page.getByRole("dialog").getByText("Drop out of the lineup?").waitFor();
  await page.getByRole("dialog").getByRole("button", { name: "Out" }).click();
  await page.waitForFunction(() => !document.querySelector("[role=dialog]"));
  assert.equal(state.actions.at(-1).confirmed, true);
  await answerColor("out");
  await page.screenshot({ path: `${output}/game-out-390.png` });

  state.refuse = "fail";
  await page.locator(".pgame-mine").getByText("In", { exact: true }).click();
  await page.getByText("Couldn’t save that.").first().waitFor();
  assert.equal(await page.locator(".pgame-mine fieldset").isDisabled(), false);
  await clearToasts(page);

  // Note through the modal.
  state.refuse = undefined;
  await page.locator(".pgame-mine").getByText("In", { exact: true }).click();
  await page
    .getByRole("button", { name: /Add note|Edit note/ })
    .first()
    .click();
  await page
    .getByRole("dialog")
    .getByRole("textbox")
    .fill("Bringing the good tape");
  await page.screenshot({ path: `${output}/game-note-390.png` });
  // A note saved without touching Timing sends no timing.
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await page.waitForFunction(() => !document.querySelector("[role=dialog]"));
  const plain = state.actions.findLast((a) => a.action === "note");
  assert.equal(plain.note, "Bringing the good tape");
  assert.equal("timing" in plain, false);
  const preview = page
    .locator(".pgame-note-row")
    .getByText(plain.note, { exact: true });
  await preview.waitFor();
  assert.equal(await page.getByText(plain.note, { exact: true }).count(), 1);
  await page.screenshot({ path: `${output}/game-note-saved-390.png` });
  await clearToasts(page);
  await page
    .getByRole("button", { name: /Add note|Edit note/ })
    .first()
    .click();
  await page
    .getByRole("dialog")
    .getByRole("textbox")
    .fill("Bringing the good tape");
  // Timing: the four choices Discord's note form offers.
  await page.getByRole("dialog").getByRole("combobox").click();
  for (const label of [
    "On time",
    "Running late",
    "Leaves early",
    "Running late, leaves early",
  ])
    await page.getByRole("option", { name: label, exact: true }).waitFor();
  await page.getByRole("option", { name: "Leaves early", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await page.waitForFunction(() => !document.querySelector("[role=dialog]"));
  const note = state.actions.findLast((a) => a.action === "note");
  assert.equal(note.note, "Bringing the good tape");
  assert.equal(note.timing, "early");
  assert.equal(note.gameId, "g1");
  await page.getByRole("button", { name: "Edit note" }).click();
  await page.getByRole("dialog").getByRole("textbox").clear();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Remove note" })
    .click();
  await preview.waitFor({ state: "hidden" });
  assert.equal(state.actions.at(-1).note, "");
  await clearToasts(page);

  // Running late, can't do it.
  // Running late: choose how late, see it in words, change it, clear it.
  const lateButton = (name) => page.getByRole("button", { name }).first();
  const lateBox = async (name) => {
    const { x, width, height } = await lateButton(name).boundingBox();
    return { x, width, height };
  };
  const pickLate = async (current, choice, minutes) => {
    await lateButton(current).click();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("button", { name: choice }).waitFor();
    const saved = actionDone(
      page,
      (a) => a.action === "running-late" && a.minutes === minutes,
    );
    await sheet.getByRole("button", { name: choice }).click();
    await saved;
    await page.waitForFunction(() => !document.querySelector("[role=dialog]"));
  };
  const lateRest = await lateBox("Running late");
  await pickLate("Running late", "10 minutes", 10);
  await lateButton("10 minutes late").waitFor();
  assert.deepEqual(await lateBox("10 minutes late"), lateRest);
  assert.equal(await lateButton("10 minutes late").isDisabled(), false);
  await clearToasts(page);
  await pickLate("10 minutes late", "15 minutes", 15);
  await lateButton("15 minutes late").waitFor();
  assert.deepEqual(await lateBox("15 minutes late"), lateRest);
  await clearToasts(page);
  await pickLate("15 minutes late", "30 minutes or more", 30);
  await lateButton("30+ minutes late").waitFor();
  assert.deepEqual(await lateBox("30+ minutes late"), lateRest);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    "running late: wider than the viewport",
  );
  await clearToasts(page);
  // At 320px the whole fact shows: the label wraps and is never cut.
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 320, height: viewport.height });
  assert.ok(
    await lateButton("30+ minutes late").evaluate(
      (node) => node.scrollWidth <= node.clientWidth,
    ),
    "running late: the label is cut at 320px",
  );
  await page.setViewportSize(viewport);
  await lateButton("30+ minutes late").click();
  const cleared = actionDone(page, (a) => a.action === "on-time");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "On time" })
    .click();
  await cleared;
  await lateButton("Running late").waitFor();
  assert.deepEqual(await lateBox("Running late"), lateRest);
  assert.ok(
    state.actions.some((a) => a.action === "running-late" && a.minutes === 10),
  );
  assert.ok(
    state.actions.some((a) => a.action === "running-late" && a.gameId === "g1"),
  );
  await clearToasts(page);
  await assertDuty(page.locator(".pgame-duty"), "beer", "beer");
  const passed = actionDone(page, (a) => a.action === "cant-do-it");
  await page.getByRole("button", { name: "Can't do it" }).click();
  await passed;
  const pass = state.actions.find((a) => a.action === "cant-do-it");
  assert.equal(pass.duty, "beer");
  await clearToasts(page);

  // Reserve opens the hollow modal and reserves nothing until submitted.
  const before = state.actions.length;
  await page.getByRole("button", { name: "Reserve" }).first().click();
  await page.getByRole("dialog").waitFor();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Go back" })
    .click();
  assert.equal(state.actions.length, before, "opening Reserve reserved");
  assert.deepEqual(errors, []);
  await context.close();

  // A cancelled game: struck time, no countdown, no lineup, the status beside the teams.
  const cancelled = await open(browser, origin, 390, "cancelled");
  await cancelled.page.goto(url(origin), { waitUntil: "domcontentloaded" });
  await cancelled.page.locator(".game-hero .sport-reading s").waitFor();
  await cancelled.page.getByText("Cancelled").first().waitFor();
  assert.equal(await cancelled.page.getByText(/Puck drop in/).count(), 0);
  assert.equal(
    await cancelled.page
      .locator(".pgame-replies, .pgame-published, .pgame-mine")
      .count(),
    0,
  );
  await cancelled.context.close();

  // The hero shows both logos, plain.
  const logos = await open(browser, origin, 390, "upcoming");
  await logos.page.goto(url(origin), { waitUntil: "domcontentloaded" });
  await logos.page.locator(".pgame").waitFor();
  assert.ok((await logos.page.locator(".pgame img.crest--logo").count()) >= 2);
  await logos.context.close();

  // A clash names the other game and answers Out there, not here.
  const clash = await open(browser, origin, 390, "clash");
  await clash.page.goto(url(origin), { waitUntil: "domcontentloaded" });
  const clashLine = clash.page.locator(".player-clash");
  await clashLine.getByText(/^Same day · Owls vs Pucks \d+:\d\d/).waitFor();
  const clashHeight = (await clashLine.boundingBox()).height;
  const outOther = actionDone(
    clash.page,
    (a) => a.action === "answer" && a.gameId === "g9",
  );
  await clashLine.getByRole("button", { name: "Out vs Pucks" }).click();
  await outOther;
  const otherOut = clash.state.actions.findLast((a) => a.action === "answer");
  assert.equal(otherOut.status, "out");
  assert.equal(otherOut.gameId, "g9");
  assert.ok(clashHeight > 0);
  assert.ok(
    await clash.page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    "clash: wider than the viewport",
  );
  await clash.context.close();

  // Sub ask.
  const sub = await open(browser, origin, 390, "sub");
  await sub.page.goto(url(origin), { waitUntil: "domcontentloaded" });
  await sub.page.getByText("Can you sub?").waitFor();
  const subbed = actionDone(sub.page, (a) => a.action === "sub-reply");
  await sub.page.getByRole("button", { name: "I'm in" }).click();
  await subbed;
  const reply = sub.state.actions.find((a) => a.action === "sub-reply");
  assert.equal(reply.reply, "accept");
  assert.equal(reply.askId, "ask-1");
  await sub.context.close();

  // Final: score, MVP, my line.
  const fin = await open(browser, origin, 390, "final");
  await fin.page.goto(url(origin), { waitUntil: "domcontentloaded" });
  await fin.page.getByRole("heading", { name: "Your game" }).waitFor();
  assert.deepEqual(await fin.page.locator(".pgame-own dt").allTextContents(), [
    "Goal",
    "Assists",
    "Points",
    "PIM",
  ]);
  assert.deepEqual(await fin.page.locator(".pgame-own dd").allTextContents(), [
    "1",
    "2",
    "3",
    "2",
  ]);
  await fin.page.getByRole("table", { name: "Skater stats" }).waitFor();
  for (const [who, names] of [
    ["Kim Lee", ["1 goal", "2 assists", "3 points"]],
    ["Bob Ray", ["1 goal", "0 assists", "1 point"]],
  ]) {
    assert.deepEqual(
      await fin.page
        .getByRole("table", { name: "Skater stats" })
        .locator("tbody tr", { hasText: who })
        .getByRole("cell")
        .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label"))),
      names,
      `final: ${who} figure names`,
    );
  }
  const timeline = fin.page.getByRole("region", { name: "Goals by period" });
  await timeline.waitFor();
  assert.deepEqual(
    await timeline.locator(".goal-timeline__period").allTextContents(),
    ["1st period", "1st period", "2nd period", "3rd period", "3rd period"],
  );
  assert.equal(await timeline.locator("li").count(), 5);
  assert.ok(await fin.page.getByText("MVP").isVisible());
  fin.state.game = "scoreOnly";
  await fin.page.reload({ waitUntil: "domcontentloaded" });
  await fin.page.getByText("MVP").waitFor();
  assert.ok(await fin.page.getByRole("img", { name: "5 to 3" }).isVisible());
  assert.ok(await fin.page.getByText("Sam Ortiz", { exact: true }).isVisible());
  assert.equal(
    await fin.page
      .locator(".pgame-own, .pgame-skaters, .goal-timeline")
      .count(),
    0,
  );
  await fin.context.close();

  // Lineup: lines from the published copy, my place marked, rink as plain text.
  const lineup = await open(browser, origin, 390, "lineup");
  await lineup.page.goto(url(origin), { waitUntil: "domcontentloaded" });
  const lines = lineup.page.getByLabel("Lineup");
  await lines.waitFor();
  assert.deepEqual(await lines.locator("h3").allTextContents(), [
    "Goalie",
    "L1",
    "L2You",
    "D1",
  ]);
  assert.equal(
    await lines.locator("[aria-current]").textContent(),
    "19Kim LeeW",
  );
  assert.ok(await lineup.page.getByText("Iceplex Rink 2").first().isVisible());
  assert.equal(await lineup.page.getByText("<:rink:").count(), 0);
  await lineup.context.close();
}
