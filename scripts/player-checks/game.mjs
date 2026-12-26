import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { asSaid } from "../said.mjs";
import {
  actionDone,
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
export const RESULT_MESSAGE =
  "https://discord.com/channels/100000000000000002/200/300";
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
        ...(mine && { slot: "L2W1" }),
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
      const g = dayGame({
        mine: null,
        teamId: "t2",
        teamName: "Owls",
        jersey: "light",
      });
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
        jersey: "light",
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
          asker: "Vic",
          counts: {
            skaters: { in: 15, max: 15 },
            goalies: { in: 1, max: 2 },
            waitlist: { skaters: 0, goalies: 0 },
          },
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
      data.game.spot = "You’re on Line 2";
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
      data.game.guest = {
        state: "accepted",
        askId: "ask-1",
        seat: "skater",
        position: "Wing",
      };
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
      data.game.myLine = null;
      data.game.mark = null;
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
      // The viewer's own night, as the server sends it (Kim Lee, p1).
      g.myLine = {
        goalie: false,
        saves: 0,
        goalsAgainst: 0,
        goals: 1,
        assists: 2,
        points: 3,
        pim: 2,
      };
      return base(g, "final", {
        hero: { ...hero("final", g), counts: null },
        sharpening: null,
        duties: [],
        lockerRoom: null,
        jersey: null,
        statsFor: "g1",
        resultUrl: RESULT_MESSAGE,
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

export async function open(browser, origin, width, scenario, extra = {}) {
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

const url = (origin, search) =>
  playerUrl(origin, "/games/g1") +
  (search ? `&${new URLSearchParams(search)}` : "");
const region = (page, name) => page.getByRole("region", { name, exact: true });
const sheet = (page, name) => page.getByRole("dialog", { name, exact: true });
const answers = (page) =>
  page.getByRole("group", { name: /^Your answer for / });
const closed = (page) =>
  page.waitForFunction(() => !document.querySelector("[role=dialog]"));
const ready = (page) =>
  page.getByRole("main").locator("a, button").first().waitFor();

/** How long until the puck drops, in minutes. */
async function minutesLeft(page) {
  const heading = page.getByRole("heading", { name: /in \d+ h \d+ min/ });
  const [, h, m] = (await heading.textContent()).match(/in (\d+) h (\d+) min/);
  return Number(h) * 60 + Number(m);
}

/** The countdown moves with time, and follows the server's clock, not the device's. */
async function assertCountdown(browser, origin) {
  for (const hours of [0, 3, -5]) {
    const { page, context, state } = await open(browser, origin, 390, "day");
    // One published game, read again at a later server time.
    const game = payload("day", state.now);
    await page.route(`${origin}/api/player/games/*`, (route) =>
      route.fulfill({
        json: { ...game, now: state.now, csrf: "csrf", guildId },
      }),
    );
    await context.clock.setSystemTime((PINNED_NOW + hours * 3600) * 1000);
    await page.goto(url(origin), { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: /in \d+ h \d+ min/ }).waitFor();
    const left = await minutesLeft(page);
    assert.ok(left > 220 && left <= 225, `device ${hours}h off read ${left}`);
    if (!hours) {
      // The server's time moves with the device's.
      state.now += 121;
      await context.clock.fastForward(121_000);
      const later = left - 2;
      await page
        .getByRole("heading", {
          name: new RegExp(`in ${Math.floor(later / 60)} h ${later % 60} min`),
        })
        .waitFor();
    }
    await context.close();
  }
}

async function assertRink(browser, origin, output) {
  const { page, context, state } = await open(
    browser,
    origin,
    390,
    "published",
  );
  await page.goto(url(origin, { detail: "lineup" }));
  const lineup = region(page, "Lineup");
  const pick = (n) => lineup.getByRole("radio", { name: `Line ${n}` });
  await pick(2).waitFor();
  assert.ok(await pick(2).isChecked(), "my line is chosen");
  assert.ok((await lineup.getByText("You", { exact: true }).count()) > 0);
  await pick(1).check();
  await page.waitForURL((u) => u.searchParams.get("line") === "1");
  await lineup.getByRole("img", { name: /late/i }).first().waitFor();
  assert.deepEqual(
    await lineup.getByRole("heading", { level: 3 }).allTextContents(),
    ["Line 1", "Pair 1", "Line 2", "Pair 2", "Goalie"],
  );
  assert.equal(await lineup.getByRole("link", { name: /Kim Lee/ }).count(), 1);
  await settle(page);
  await page.screenshot({ path: `${output}/game-full-lineup.png` });
  const replies = page.getByRole("button", { name: "Who’s in" });
  await page.goto(url(origin));
  await replies.click();
  const who = sheet(page, "Who’s in");
  await who.waitFor();
  assert.equal(new URL(page.url()).searchParams.get("detail"), "replies");
  for (const name of [
    "Max Pell",
    "Sam Ortiz",
    "Kim Lee|You",
    "Tom Hale",
    "Lee Moss",
    "Cy Dorn",
    "Gus Dale",
    "Rob Lund",
  ])
    assert.equal(
      await who.getByRole("link", { name: new RegExp(name) }).count(),
      1,
      name,
    );
  await page.goBack();
  await who.waitFor({ state: "hidden" });
  await page.goForward();
  await who.waitFor();
  await page.keyboard.press("Escape");
  await who.waitFor({ state: "hidden" });
  await settle(page);
  assert.ok(await replies.evaluate((el) => el === document.activeElement));
  // A publication arriving at puck drop may change an assignment, never the reader's chosen line.
  await page.goto(url(origin, { line: "1" }));
  await pick(1).waitFor();
  assert.ok(await pick(1).isChecked());
  state.game = "started";
  const refreshed = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/player/games/g1",
  );
  await page.clock.fastForward(21_000);
  await refreshed;
  await lineup
    .getByRole("img", { name: /late/i })
    .waitFor({ state: "detached" });
  assert.ok(await pick(1).isChecked());
  assert.equal(new URL(page.url()).searchParams.get("line"), "1");
  await page.goto(url(origin));
  await page.getByRole("heading", { name: /On now/ }).waitFor();
  assert.equal(await answers(page).count(), 0);
  assert.equal(
    await page
      .getByRole("button", { name: /Running late|minutes late/ })
      .count(),
    0,
  );
  await page.getByRole("button", { name: /^Details/ }).click();
  await sheet(page, "Details").waitFor();
  assert.equal(
    await page.getByRole("button", { name: /Can’t do it/ }).count(),
    0,
  );
  await context.close();
}

async function assertReports(browser, origin, output) {
  const { page, context, state } = await open(browser, origin, 390, "goalie");
  const main = page.getByRole("main");
  const night = page.getByRole("heading", { name: "Your night" });
  const goals = page.getByRole("list", { name: "Goals" });
  const stats = page.getByRole("table", { name: "Skater stats" });
  const visit = async (scenario) => {
    state.game = scenario;
    await page.goto(url(origin), { waitUntil: "domcontentloaded" });
    await ready(page);
    await settle(page);
    await noOverflow(page, scenario);
  };
  await visit("goalie");
  await night.waitFor();
  // A side that takes its column leaves the score where it stands.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 1440, height: 900 });
  const when = page.locator(".stride-game-after__when");
  const top = () => when.evaluate((node) => node.getBoundingClientRect().top);
  const before = await top();
  const wing = (value) =>
    page
      .locator(".shell-shell")
      .evaluate((node, value) => node.setAttribute("data-wing", value), value);
  await wing("beside");
  assert.equal(await top(), before, "the score jumps when a side opens");
  await wing("none");
  await page.setViewportSize(size);
  for (const fact of ["MVP", "31 saves", "3 goals against"])
    assert.ok(
      await main.getByText(fact, { exact: true }).first().isVisible(),
      fact,
    );
  const goalies = page.getByRole("list", { name: "Goalies" });
  assert.match(await goalies.textContent(), /00Kim Lee.*31 saves, \.912/);
  assert.equal(await main.getByRole("img", { name: "MVP" }).count(), 1);
  // A numeral of zero is a number, in the goal that is told and in the table.
  await goals.getByRole("button").last().click();
  await main
    .getByRole("paragraph")
    .filter({ hasText: /^0Ari Spark/ })
    .waitFor();
  assert.equal(
    await stats
      .getByRole("row")
      .filter({ hasText: /^0Ari Spark/ })
      .count(),
    1,
  );
  for (const [scenario, word] of [
    ["overtime", "Won 5–4 in overtime"],
    ["forfeit", "Lost 0–1 by forfeit"],
    ["unscored", "No score reported"],
    ["scoreless", "Final"],
    ["pending", "No score yet"],
    ["practiced", "Practice is over"],
    ["postponed", "Postponed"],
  ]) {
    await visit(scenario);
    const text = await main.textContent();
    if (scenario === "overtime") {
      assert.match(text, /Unofficial, OT/);
      await goals.getByRole("button", { name: /^OT 1:03\./ }).waitFor();
    } else if (scenario === "forfeit") assert.match(text, /Forfeit/);
    else if (scenario === "scoreless")
      await page
        .getByRole("img", { name: /Blue Team 0, Ice Hogs 0/ })
        .waitFor();
    else assert.ok(text.includes(word), `${scenario} ${text}`);
    if (scenario === "unscored" || scenario === "postponed") {
      assert.equal(await night.count(), 0, scenario);
      assert.equal(await stats.count(), 0, scenario);
      assert.equal(
        await page.getByRole("button", { name: "Who’s in" }).count(),
        0,
        scenario,
      );
    }
    assert.equal(await answers(page).count(), 0, scenario);
  }
  await visit("practice");
  assert.match(await main.textContent(), /practice/i);
  await visit("guest");
  await main.getByText("Subbing, Line 2, left wing").waitFor();
  await main.getByText("Full bench, 1 goalie", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Who’s in" }).count(), 0);
  assert.equal(await region(page, "Lineup").count(), 0);
  assert.equal(await page.getByRole("heading", { name: /^vs / }).count(), 0);
  assert.equal(await night.count(), 0);
  assert.equal(
    await page.getByRole("button", { name: /^(Share|Update) room$/ }).count(),
    0,
  );
  const guide = new URL(
    await main
      .getByRole("link", { name: "Iceplex, Rink 2" })
      .getAttribute("href"),
    origin,
  );
  assert.equal(guide.pathname, new URL(url(origin)).pathname);
  assert.match(guide.searchParams.get("side"), /^rink\//);
  await page.screenshot({ path: `${output}/game-guest.png` });
  await page.getByRole("button", { name: /^Details/ }).click();
  const details = sheet(page, "Details");
  await details.waitFor();
  assert.equal(await details.getByRole("list", { name: "Duties" }).count(), 0);
  await details.getByRole("link", { name: "Rink guide" }).waitFor();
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
    await page.goto(url(origin, { detail: "details" }));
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

async function assertStates(browser, origin, output) {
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
      if (name === "loading") await page.getByRole("main").waitFor();
      else if (name === "failure")
        await page.getByRole("button", { name: /try again|retry/i }).waitFor();
      else await ready(page);
      await settle(page);
      await noOverflow(page, `game ${name} ${width}`);
      if (name === "numbered") {
        await page.goto(url(origin, { detail: "lineup" }));
        const lineup = region(page, "Lineup");
        await lineup.getByRole("heading", { name: "Line 2" }).waitFor();
        assert.equal(await lineup.getByRole("radio").count(), 0);
        assert.equal(await lineup.getByRole("listitem").count(), 11);
        assert.doesNotMatch(
          await lineup.textContent(),
          /wing|center|defense|L2S1|\bX\b/i,
        );
        await settle(page);
      }
      // The opponent's published lines: under the team's name, best first; no section without them.
      const them = page.getByRole("table", { name: "Leaders of Ice Hogs" });
      if (name === "opponent" || name === "published") {
        await page
          .getByRole("button", {
            name: /Ice Hogs (Their top scorer|Game prep)/,
          })
          .click();
        await them.waitFor();
        assert.deepEqual(
          await them.getByRole("rowheader").allTextContents(),
          ["Dmitri Volkov-Standish", "Cal Brandt", "Ed Moss", "Jo Pike"],
          `opponent ${width}: order`,
        );
        assert.deepEqual(
          await them
            .getByRole("row")
            .nth(1)
            .getByRole("cell")
            .allTextContents(),
          ["12", "9", "11", "20"],
          `opponent ${width}: figures`,
        );
        for (const words of ["Games played", "Goals", "Assists", "Points"])
          assert.equal(await them.getByTitle(words).count(), 1, words);
        await settle(page);
        await noOverflow(page, `opponent ${width}`);
      } else assert.equal(await them.count(), 0, `${name} ${width}`);
      await page.screenshot({
        path: `${output}/game-${name}-${width}.png`,
        fullPage: true,
      });
      if (name === "late") {
        await page.getByRole("button", { name: "30+ minutes late" }).click();
        await page
          .getByRole("button", { name: "On time", exact: true })
          .waitFor();
        await settle(page);
        await noOverflow(page, `late picker ${width}`);
        await page.screenshot({
          path: `${output}/game-late-sheet-${width}.png`,
        });
      }
      await context.close();
    }
}

/** The chosen answer is pressed and has its colour. It fades in. */
async function assertChosen(page, name, status) {
  const chosen = answers(page).getByRole("button", { name, exact: true });
  await chosen.and(page.locator("[aria-pressed=true]")).waitFor();
  await page.waitForFunction((status) => {
    const fill = document.querySelector(
      ".stride-next__answer .ui-slab__thumb > i",
    );
    if (!fill) return false;
    const sample = document.createElement("span");
    sample.style.color =
      status === "out" ? "var(--snow)" : `var(--answer-${status})`;
    fill.append(sample);
    const matches =
      getComputedStyle(fill).backgroundColor === getComputedStyle(sample).color;
    sample.remove();
    return matches;
  }, status);
}

async function assertWrites(browser, origin, output) {
  const { page, state, context } = await open(browser, origin, 390, "day");
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url(origin), { waitUntil: "domcontentloaded" });
  const main = page.getByRole("main");
  await main
    .getByText(/Locker room 3/)
    .first()
    .waitFor();
  // The shell carries the Rally link; the page adds none of its own.
  assert.equal(await main.getByRole("link", { name: "Rally" }).count(), 0);
  await page.getByRole("link", { name: "Rally" }).first().waitFor();
  await main.getByText(/No goalie/).waitFor();
  const press = (name) =>
    answers(page).getByRole("button", { name, exact: true }).click();
  const confirm = (title, name) =>
    sheet(page, title).getByRole("button", { name, exact: true }).click();

  await assertChosen(page, "In", "in");
  // Leaving a published lineup is asked about first. The version rides along.
  await press("Maybe");
  await page.getByRole("dialog").getByRole("button", { name: "Maybe" }).click();
  await page
    .getByText(/^Maybe for \w+\.?$/)
    .first()
    .waitFor();
  assert.equal(await page.getByText(/^Maybe for \w+\.?$/).count(), 1);
  await assertChosen(page, "Maybe", "maybe");
  const answered = state.actions.at(-1);
  assert.equal(answered.action, "answer");
  assert.equal(answered.status, "maybe");
  assert.equal(answered.expectedVersion, 1);
  assert.match(answered.requestId, /^[0-9a-f-]{36}$/);

  state.refuse = "changed";
  await press("Out");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "I’m out" })
    .click();
  await page
    .getByText(/^Answers changed\./)
    .first()
    .waitFor();
  await closed(page);

  // The server asks where the page did not know there was a spot to lose.
  {
    const unaware = await open(browser, origin, 390, "day");
    const game = payload("day", unaware.state.now);
    game.game.spot = null;
    await unaware.page.route(`${origin}/api/player/games/*`, (route) =>
      route.fulfill({ json: { ...game, csrf: "csrf", guildId } }),
    );
    unaware.state.refuse = "confirm";
    await unaware.page.goto(url(origin));
    await answers(unaware.page).getByRole("button", { name: "Out" }).click();
    const sure = actionDone(unaware.page, (a) => a.confirmed === true);
    await unaware.page
      .getByRole("dialog", { name: "Drop out of the lineup?" })
      .getByRole("button", { name: "Out", exact: true })
      .click();
    await sure;
    await assertChosen(unaware.page, "Out", "out");
    await unaware.page.screenshot({ path: `${output}/game-out-390.png` });
    await unaware.context.close();
  }

  // The person is in, so pressing In sends nothing: Maybe is asked about, then refused.
  state.refuse = "fail";
  await press("Maybe");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Maybe", exact: true })
    .click();
  await page.getByText(asSaid("Couldn’t save that.")).first().waitFor();
  await closed(page);
  assert.equal(
    await answers(page).getByRole("button", { name: "Maybe" }).isDisabled(),
    false,
  );
  await assertChosen(page, "In", "in");
  await clearToasts(page);

  // Note through the modal.
  state.refuse = undefined;
  await press("In");
  await assertChosen(page, "In", "in");
  await clearToasts(page);
  const openNote = () =>
    main.getByRole("button", { name: /^(Add|Edit) note$/ }).click();
  const dialog = page.getByRole("dialog");
  await openNote();
  await dialog.getByRole("textbox").fill("Bringing the good tape");
  await page.screenshot({ path: `${output}/game-note-390.png` });
  // A note saved without touching Timing sends no timing.
  await dialog.getByRole("button", { name: "Save" }).click();
  await closed(page);
  const plain = state.actions.findLast((a) => a.action === "note");
  assert.equal(plain.note, "Bringing the good tape");
  assert.equal("timing" in plain, false);
  await clearToasts(page);
  await page.getByRole("button", { name: /^Details/ }).click();
  const preview = sheet(page, "Details").getByText(plain.note, { exact: true });
  await preview.waitFor();
  assert.equal(await page.getByText(plain.note, { exact: true }).count(), 1);
  await page.screenshot({ path: `${output}/game-note-saved-390.png` });
  await page.keyboard.press("Escape");
  await closed(page);
  await openNote();
  await dialog.getByRole("textbox").fill("Bringing the good tape");
  // Late has its one picker, opened from here too; leaving early is a switch beside it.
  await dialog.getByRole("button", { name: "Running late" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  assert.equal(
    await dialog.getByRole("textbox").inputValue(),
    "Bringing the good tape",
  );
  await dialog.getByRole("switch", { name: "Leaves early" }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await closed(page);
  const note = state.actions.findLast((a) => a.action === "note");
  assert.equal(note.note, "Bringing the good tape");
  assert.equal(note.timing, "early");
  assert.equal(note.gameId, "g1");
  await clearToasts(page);
  await openNote();
  await dialog.getByRole("textbox").clear();
  await dialog.getByRole("button", { name: "Remove note" }).click();
  await closed(page);
  await main.getByRole("button", { name: "Add note" }).waitFor();
  assert.equal(state.actions.at(-1).note, "");
  await clearToasts(page);

  // Running late: choose how late, see it in words, change it, clear it.
  const lateButton = (name) => main.getByRole("button", { name, exact: true });
  const pickLate = async (current, choice, action, minutes) => {
    await lateButton(current).click();
    const saved = actionDone(
      page,
      (a) => a.action === action && a.minutes === minutes,
    );
    await page.getByRole("button", { name: choice, exact: true }).click();
    await saved;
    await clearToasts(page);
    await page.getByRole("button", { name: "Done" }).click();
  };
  const lateBox = async (name) => {
    const { x, width, height } = await lateButton(name).boundingBox();
    return { x, width, height };
  };
  const lateRest = await lateBox("Running late");
  let current = "Running late";
  for (const [choice, minutes, label] of [
    ["10 minutes", 10, "10 minutes late"],
    ["15 minutes", 15, "15 minutes late"],
    ["30 minutes or more", 30, "30+ minutes late"],
  ]) {
    await pickLate(current, choice, "running-late", minutes);
    await lateButton(label).waitFor();
    await settle(page);
    assert.deepEqual(await lateBox(label), lateRest, label);
    assert.equal(await lateButton(label).isDisabled(), false);
    current = label;
  }
  await noOverflow(page, "running late");
  // At 320px the whole fact shows: the label wraps and is never cut.
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 320, height: viewport.height });
  assert.ok(
    await lateButton(current).evaluate(
      (node) => node.scrollWidth <= node.clientWidth,
    ),
    "running late: the label is cut at 320px",
  );
  await page.setViewportSize(viewport);
  await pickLate(current, "On time", "on-time", undefined);
  await lateButton("Running late").waitFor();
  await settle(page);
  assert.deepEqual(await lateBox("Running late"), lateRest);
  assert.ok(
    state.actions.some((a) => a.action === "running-late" && a.gameId === "g1"),
  );

  // Can't do it.
  await page.getByRole("button", { name: /^Details/ }).click();
  const details = sheet(page, "Details");
  const duties = details.getByRole("list", { name: "Duties" });
  await duties.getByText("Beer, you").waitFor();
  const mark = duties.getByRole("listitem").filter({ hasText: "Beer, you" });
  assert.equal(
    await mark.locator("svg.lucide-beer[aria-hidden=true]").count(),
    1,
  );
  const passed = actionDone(page, (a) => a.action === "cant-do-it");
  await details.getByRole("button", { name: "Can’t do it, Beer" }).click();
  await confirm("Can’t do beer?", "Can’t do it");
  await passed;
  assert.equal(
    state.actions.find((a) => a.action === "cant-do-it").duty,
    "beer",
  );
  await clearToasts(page);

  // Reserve opens the hollow modal and reserves nothing until submitted.
  const before = state.actions.length;
  await details.getByRole("button", { name: "Reserve" }).first().click();
  await page.getByRole("button", { name: "Go back" }).click();
  assert.equal(state.actions.length, before, "opening Reserve reserved");
  assert.deepEqual(errors, []);
  await context.close();
}

async function assertOthers(browser, origin) {
  const visit = async (scenario) => {
    const opened = await open(browser, origin, 390, scenario);
    await opened.page.goto(url(origin), { waitUntil: "domcontentloaded" });
    await ready(opened.page);
    return { ...opened, main: opened.page.getByRole("main") };
  };

  // A cancelled game: struck time, no countdown, no replies, lineup or part of mine.
  const off = await visit("cancelled");
  await off.main.getByText(asSaid("Cancelled. No ice that night.")).waitFor();
  // The struck time says so after its numbers.
  await off.main.getByText(", not played", { exact: true }).first().waitFor();
  assert.equal(
    await off.page.getByRole("heading", { name: /in \d+ h/ }).count(),
    0,
  );
  assert.equal(
    await off.page.getByRole("button", { name: "Who’s in" }).count(),
    0,
  );
  assert.equal(
    await off.page.getByRole("heading", { name: "Lineup" }).count(),
    0,
  );
  assert.equal(await answers(off.page).count(), 0);
  await off.context.close();

  // Both logos, plain.
  const logos = await visit("upcoming");
  assert.ok((await logos.main.locator("img.crest--logo").count()) >= 2);
  await logos.context.close();

  // A clash names the other game and answers Out there, not here.
  const clash = await visit("clash");
  await clash.main.getByText(/^Owls vs Pucks too, \d+:\d\d/).waitFor();
  const outOther = actionDone(
    clash.page,
    (a) => a.action === "answer" && a.gameId === "g9",
  );
  await clash.main.getByRole("button", { name: "Out vs Pucks" }).click();
  await outOther;
  const otherOut = clash.state.actions.findLast((a) => a.action === "answer");
  assert.equal(otherOut.status, "out");
  assert.equal(otherOut.gameId, "g9");
  await noOverflow(clash.page, "clash");
  await clash.context.close();

  // Sub ask.
  const sub = await visit("sub");
  await sub.main.getByText("Can you sub?").waitFor();
  // Who asks, until when, what to wear and who is in.
  for (const said of [
    "Vic asks",
    /^Answer by /,
    "Light jersey",
    "Full bench, 1 goalie",
  ])
    await sub.main.getByText(said).first().waitFor();
  const subbed = actionDone(sub.page, (a) => a.action === "sub-reply");
  await sub.main.getByRole("button", { name: "I’m in" }).click();
  await subbed;
  const reply = sub.state.actions.find((a) => a.action === "sub-reply");
  assert.equal(reply.reply, "accept");
  assert.equal(reply.askId, "ask-1");
  await sub.context.close();

  // Final: score, MVP, my line.
  const fin = await visit("final");
  const { page, main } = fin;
  await page.getByRole("heading", { name: "Your night" }).waitFor();
  for (const fact of ["1 goal", "2 assists", "2 PIM"])
    assert.ok(
      await main.getByText(fact, { exact: true }).first().isVisible(),
      fact,
    );
  const stats = page.getByRole("table", { name: "Skater stats" });
  for (const [who, names] of [
    ["Kim Lee", ["1 goal", "2 assists", "3 points"]],
    ["Bob Ray", ["1 goal", "0 assists", "1 point"]],
  ]) {
    const row = stats.getByRole("row").filter({ hasText: who });
    for (const words of names)
      assert.equal(
        await row.getByTitle(words, { exact: true }).count(),
        1,
        words,
      );
  }
  const goals = page.getByRole("list", { name: "Goals" }).getByRole("button");
  assert.deepEqual(
    (await goals.evaluateAll((els) => els.map((el) => el.ariaLabel))).map(
      (label) => label.split(" ")[0],
    ),
    ["1st", "1st", "2nd", "3rd", "3rd"],
  );
  assert.ok(await main.getByRole("img", { name: "MVP" }).isVisible());
  fin.state.game = "scoreOnly";
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("img", { name: /Blue Team 5, Ice Hogs 3/ }).waitFor();
  const best = main.getByRole("list", { name: "Most valuable" });
  await best.getByText("Sam Ortiz").waitFor();
  assert.ok(await best.getByRole("img", { name: "MVP" }).isVisible());
  assert.equal(await stats.count(), 0);
  assert.equal(await goals.count(), 0);
  await fin.context.close();

  // Lineup: lines from the published copy, my place marked, rink as plain text.
  const lineup = await open(browser, origin, 390, "lineup");
  await lineup.page.goto(url(origin, { detail: "lineup" }));
  const lines = region(lineup.page, "Lineup");
  await lines.waitFor();
  await lines.getByRole("heading", { name: "Goalie" }).waitFor();
  assert.match(
    await lines.locator("[aria-current]").textContent(),
    /19Kim Lee/,
  );
  assert.equal(await lineup.page.getByText("<:rink:").count(), 0);
  // My place is said on the page itself, with the lineup shut.
  await lineup.page.goto(url(origin));
  await lineup.page
    .getByText(/Line 2, left wing/)
    .first()
    .waitFor();
  await lineup.page.getByText("Iceplex, Rink 2").first().waitFor();
  assert.equal(await lineup.page.getByText("<:rink:").count(), 0);
  await lineup.context.close();
}

export default async function ({ browser, origin, output }) {
  await checkOfferExpiry(browser, origin);
  await assertCountdown(browser, origin);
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
    await page.getByText(/No goalie/).waitFor();
    assert.equal(await page.getByText(/No goalie/).count(), 1);
    await page.goto(url(origin, { detail: "lineup" }));
    const lineup = region(page, "Lineup");
    await lineup.waitFor();
    await settle(page);
    await page.screenshot({ path: `${output}/game-goalie-out.png` });
    assert.equal(
      await lineup.getByRole("link", { name: /Kim Lee/ }).count(),
      1,
    );
    await context.close();
  }
  await assertWrites(browser, origin, output);
  await assertOthers(browser, origin);
  await assertStates(browser, origin, output);
}
