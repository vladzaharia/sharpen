import sharp from "sharp";
import { fixtureMedia } from "../browser-media.mjs";
import {
  game,
  hero,
  mePayload,
  mockPlayer,
  playerUrl,
  registration,
  sharpeningPayload,
} from "../player-checks/fixture.mjs";
import { capture, contextOptions, origin } from "./common.mjs";

const crest = (fill, letter) =>
  sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="20" fill="${fill}"/><text x="48" y="64" font-size="52" font-family="Helvetica" font-weight="700" text-anchor="middle" fill="#fff">${letter}</text></svg>`,
    ),
  )
    .png()
    .toBuffer();

/** Thursday, December 17, 2026, 5:45 PM in Los Angeles: three hours forty-five minutes before the Northshore game. */
const evening = Date.UTC(2026, 11, 18, 1, 45, 0) / 1000;
/** Thursday, December 17, 2026, 8:48 PM: the pinned clock of every shot, 42 minutes before the Northshore game. */
const week = Date.UTC(2026, 11, 18, 4, 48, 0) / 1000;
/** Every Ice Owls game, the same as the dashboard and Game Day shots: [id, date, 9:30 PM, opponent, rink, score]. */
const OWN = [
  ["o1", "2026-12-03", "Wolves", "Kirkland, Rink 1", [4, 2]],
  ["o2", "2026-12-10", "Lakers", "Renton", [1, 3]],
  ["o3", "2026-12-17", "Northshore", "Kirkland, Rink 2", null],
  ["o4", "2026-12-23", "Fog Hawks", "Kirkland, Rink 1", null],
  ["o5", "2027-01-07", "Wolves", "Renton", null],
  ["o6", "2027-01-14", "Lakers", "Snoqualmie", null],
  ["o7", "2027-01-21", "Fog Hawks", "Kirkland, Rink 2", "cancelled"],
];
const pst = (date, hour = 21, minute = 30) => {
  const [y, m, d] = date.split("-").map(Number);
  // December and January are Pacific standard time, eight hours behind UTC.
  return Date.UTC(y, m - 1, d, hour + 8, minute) / 1000;
};
const owned = ([id, date, opponent, place, outcome]) => {
  const startsAt = pst(date);
  const past = startsAt < week;
  const cancelled = outcome === "cancelled";
  const [forGoals, against] = past ? outcome : [0, 0];
  return game(id, startsAt, {
    teamName: "Ice Owls",
    teamLogo: "/team-logos/ice-owls.png",
    opponent,
    place,
    startsAt,
    endsAt: startsAt + 3600,
    state: cancelled ? "cancelled" : past ? "final" : "scheduled",
    result: past
      ? {
          score: `${forGoals > against ? "Won" : "Lost"} ${forGoals}–${against}`,
          unofficial: false,
          goalsFor: forGoals,
          goalsAgainst: against,
          mvp: null,
        }
      : null,
    myLine: past
      ? {
          goalie: false,
          goals: forGoals > against ? 2 : 0,
          assists: forGoals > against ? 1 : 0,
          points: forGoals > against ? 3 : 0,
          pim: 0,
          saves: 0,
          goalsAgainst: 0,
        }
      : undefined,
    mine:
      past || cancelled || id === "o4"
        ? null
        : {
            status: "in",
            late: false,
            runningLate: null,
            leavesEarly: false,
            note: "",
            away: false,
            version: 1,
          },
    duties: id === "o3" ? ["beer"] : [],
    previousStartsAt: id === "o5" ? pst(date, 20, 45) : null,
    reconfirm: id === "o5",
    waitlist: null,
  });
};
const ownGames = OWN.map(owned);

/** The sharpening page, on the same sessions as the dashboard: Friday skills class and Sunday practice, and one before the Fog Hawks game. */
const sharpening = () => {
  const base = sharpeningPayload(week);
  const session = (id, description, date, hour, minute, over) => ({
    ...base.sessions[1],
    id,
    description,
    startsAt: pst(date, hour, minute),
    endsAt: pst(date, hour + 1, minute),
    capacity: 6,
    free: 2,
    full: false,
    closed: false,
    mine: false,
    game: null,
    ...over,
  });
  const fog = ownGames[3];
  return {
    ...base,
    sessions: [
      session("s-mine", "Friday skills class", "2026-12-18", 18, 0, {
        capacity: 3,
        free: 2,
        mine: true,
      }),
      session("s-open", "Sunday practice", "2026-12-20", 18, 0, {
        capacity: 5,
        free: 3,
      }),
      session("s-game", "Before puck drop", "2026-12-23", 20, 30, {
        game: {
          id: fog.id,
          teamId: fog.teamId,
          teamName: "Ice Owls",
          opponent: "Fog Hawks",
          teamLogo: fog.teamLogo,
          opponentLogo: null,
          name: "Ice Owls vs Fog Hawks",
        },
      }),
    ],
    reservations: [
      {
        ...base.reservations[0],
        sessionId: "s-mine",
        description: "Friday skills class",
        startsAt: pst("2026-12-18", 18, 0),
        at: pst("2026-12-18", 18, 10),
      },
    ],
    requests: [{ ...base.requests[0], createdAt: pst("2026-12-09", 12, 0) }],
    history: [
      {
        ...base.history[0],
        description: "Sunday practice",
        at: pst("2026-12-13", 18, 20),
      },
      { ...base.history[1], at: pst("2026-12-03", 18, 0) },
      {
        ...base.history[2],
        description: "Friday skills class",
        at: pst("2026-11-27", 18, 15),
      },
    ],
  };
};

/** The games in every list are the Ice Owls games above, not the fixture's. */
const retime = (request, json) => {
  const url = new URL(request.url());
  if (url.pathname === "/api/player/games" && json.segment !== "leaders") {
    const team = url.searchParams.get("team");
    const mine = team === "t2" ? [] : ownGames;
    return {
      ...json,
      games:
        json.segment === "results"
          ? mine.filter((g) => g.startsAt < week).reverse()
          : mine.filter((g) => g.startsAt >= week),
    };
  }
  if (url.pathname === "/api/player/schedule") {
    const from = url.searchParams.get("from") ?? "2026-12-17";
    const to = url.searchParams.get("to") ?? "2026-12-30";
    const types = url.searchParams.get("types")?.split(",");
    const games =
      !types || types.includes("game")
        ? ownGames
            .filter(
              (g) =>
                g.startsAt >= pst(from, 0, 0) && g.startsAt <= pst(to, 23, 59),
            )
            .map((g) => ({ type: "game", startsAt: g.startsAt, game: g }))
        : [];
    return {
      ...json,
      items: [
        ...json.items.filter((item) => item.type !== "game"),
        ...games,
      ].sort((a, b) => a.startsAt - b.startsAt),
    };
  }
  if (url.pathname === "/api/player/me" && json.nextGame)
    return {
      ...json,
      nextGame: ownGames[2],
      lastGames: json.lastGames.slice(0, 2).map((game, i) => ({
        ...game,
        opponent: i ? "Lakers" : "Wolves",
        score: i ? "Lost 1–3" : "Won 4–2",
        startsAt: ownGames[i].startsAt,
      })),
    };
  if (url.pathname === "/api/player" && json.stream) {
    return {
      ...json,
      stream: json.stream.map((item) =>
        item.kind === "time-changed"
          ? { ...item, game: ownGames[4] }
          : item.kind === "unanswered"
            ? { ...item, game: ownGames[3] }
            : item.kind === "ask"
              ? {
                  ...item,
                  ask: {
                    ...item.ask,
                    game: {
                      ...item.ask.game,
                      startsAt: pst("2026-12-20", 19, 15),
                      endsAt: pst("2026-12-20", 20, 15),
                      place: "Renton",
                    },
                  },
                }
              : item,
      ),
      lastGame: json.lastGame ? ownGames[1] : null,
    };
  }
  return json;
};

/** The fixture's own names, swapped for the cast on the way out of the mock. */
const words = [
  ["Blue Team", "Ice Owls"],
  ["Purple Team", "Barn Owls"],
  ["Kim Lee", "Kim"],
  ["Ice Hogs", "Northshore"],
  ["Iceplex Rink 2", "Kirkland, Rink 2"],
  ["Iceplex Rink 1", "Kirkland, Rink 1"],
  ["Iceplex", "Kirkland"],
  ["Bears", "Lakers"],
  ["Sam Ortiz", "Sam"],
  ["Dee Moss", "Dee"],
  ["Remy Boucher", "Dee"],
  ["Kraken", "Renton"],
  ['"Owls"', '"Northshore"'],
];
const swap = (text) => {
  const pattern = new RegExp(words.map(([from]) => from).join("|"), "g");
  return text.replace(
    pattern,
    (hit) => words.find(([from]) => from === hit)[1],
  );
};
export const renamed = (page) => ({
  route: (url, handler) =>
    page.route(url, (route, request) =>
      handler(
        new Proxy(route, {
          get: (target, key) =>
            key === "fulfill"
              ? (options) =>
                  target.fulfill(
                    options?.json &&
                      new URL(request.url()).pathname !== "/api/player/rules"
                      ? {
                          ...options,
                          json: JSON.parse(
                            swap(JSON.stringify(retime(request, options.json))),
                          ),
                        }
                      : options,
                  )
              : typeof target[key] === "function"
                ? target[key].bind(target)
                : target[key],
        }),
        request,
      ),
    ),
});

export async function run(browser, kinds) {
  for (const kind of kinds) {
    const open = async (initial = {}, at = week) => {
      const now = at;
      const context = await browser.newContext(contextOptions(kind));
      await context.clock.install({ time: now * 1000 });
      const page = await context.newPage();
      await fixtureMedia(page);
      const logos = {
        hogs: await crest("#0f766e", "N"),
        wolves: await crest("#7c3aed", "W"),
      };
      for (const [file, body] of Object.entries(logos))
        await page.route(`${origin}/team-logos/${file}.png`, (route) =>
          route.fulfill({ body, contentType: "image/png" }),
        );
      const state = await mockPlayer(renamed(page), origin, {
        now,
        ...initial,
      });
      state.sharpening ??= sharpening();
      return { page, state, context };
    };
    const shot = (t, name, options) =>
      capture(t.page, `player-${name}-${kind}`, options);
    const go = async (t, path, ready) => {
      await t.page.goto(playerUrl(origin, path), {
        waitUntil: "domcontentloaded",
      });
      await t.page.waitForSelector(ready ?? "main, [role=main], .player-page", {
        timeout: 15000,
      });
      await t.page.waitForTimeout(1500);
    };

    const stats = [
      {
        teamId: "t1",
        teamName: "Ice Owls",
        line: {
          games: 12,
          goals: 8,
          assists: 10,
          points: 18,
          goalieGames: 0,
          saves: 0,
          shotsAgainst: 0,
          goalsAgainst: 0,
          savePct: null,
          shutouts: 0,
          pim: 6,
        },
        reliability: { answered: 12, of: 12, noShows: 0, played: 12 },
      },
    ];
    for (const [name, path, initial, options, at] of [
      ["home", "", { scenario: "day" }, { fit: true }, evening],
      ["games", "/games", {}, {}],
      ["schedule", "/schedule", {}, {}],
      ["sharpening", "/sharpening", {}, {}],
      [
        "profile",
        "/profile",
        { meFields: { stats, skates: { current: "1/2″", preferred: "5/8″" } } },
        {},
      ],
      ["settings", "/settings", { meFields: {} }, {}],
    ]) {
      const t = await open(initial, at);
      await go(t, path);
      await shot(t, name, options);
      await t.context.close();
    }
    // One game
    {
      const t = await open();
      const g = game("g1", week, {
        startsAt: pst("2026-12-17"),
        endsAt: pst("2026-12-17") + 3600,
        place: "Kirkland, Rink 2 · Locker room 3",
        opponentTeamLogo: "/team-logos/hogs.png",
        spot: "Line 1, center",
        teamName: "Ice Owls",
        opponent: "Northshore",
        teamLogo: "/team-logos/ice-owls.png",
      });
      const seat = (personId, name, numeral, position, o = {}) => ({
        personId,
        numeral,
        name,
        position,
        sub: false,
        late: false,
        leavesEarly: false,
        ...o,
      });
      const rows = (key, list) => ({ key, rows: list });
      const gamePage = (opponent) => (route) =>
        route.fulfill({
          json: {
            csrf: "csrf",
            guildId: "100000000000000002",
            now: week,
            game: g,
            hero: {
              ...hero("day", week),
              startsAt: g.startsAt,
              endsAt: g.endsAt,
              game: g,
              counts: {
                skaters: { in: 11, max: 15 },
                goalies: { in: 1, max: 2 },
                waitlist: { skaters: 1, goalies: 0 },
              },
              lockerRoom: "Locker room 3",
              jersey: "dark",
            },
            whoIsIn: {
              header: { skaters: { in: 11, max: 15 }, goalies: 1 },
              groups: [
                rows("goalies", [seat("p0", "Dee", "31", "G")]),
                rows("C", [
                  seat("p1", "Kim", "19", "C", { duties: ["beer"] }),
                  seat("p2", "Sam", "7", "C"),
                ]),
                rows("W", [
                  seat("p3", "Nik", "4", "W"),
                  seat("p4", "Moe", "12", "W"),
                  seat("p5", "Bo", "8", "W"),
                  seat("p6", "Rae", "9", "W"),
                ]),
                rows("D", [
                  seat("p7", "Ola", "2", "D"),
                  seat("p8", "Tay", "17", "D"),
                  seat("p9", "Gus", "55", "D", { sub: true }),
                  seat("p10", "Lu", "27", "D"),
                ]),
                rows("waitlist", [seat("p11", "Jo", "22", "W", { place: 1 })]),
                rows("maybe", []),
                rows("none", []),
                rows("out", []),
              ],
              gap: null,
              duties: [],
              viewerIsSub: false,
            },
            duties: [
              {
                duty: "beer",
                personId: "p1",
                holder: "Kim",
                mine: true,
                mayPass: true,
              },
            ],
            sharpening: null,
            statsFor: null,
            ask: null,
            runningLate: false,
            lockerRoom: "Locker room 3",
            jersey: "dark",
            played: null,
            lineup: null,
            rink: "Kirkland, Rink 2",
            gameDay: true,
            opponent,
          },
        });
      await t.page.route(`${origin}/api/player/games/*`, gamePage(null));
      await go(t, "/games");
      await t.page.getByText("Northshore").first().click();
      await t.page.waitForTimeout(2000);
      await shot(t, "game", { fit: true });
      // The opponent's published lines, from the league: at least 3 games each, best first.
      const line = (name, games, goals, assists) => ({
        name,
        games,
        goals,
        assists,
        points: goals + assists,
      });
      await t.page.route(
        `${origin}/api/player/games/*`,
        gamePage({
          name: "Northshore",
          skaters: [
            line("Dane", 9, 8, 5),
            line("Mo", 7, 3, 6),
            line("Lee", 8, 0, 7),
            line("Fitz", 9, 4, 2),
            line("Roy", 6, 2, 3),
          ],
        }),
      );
      await t.page.reload({ waitUntil: "domcontentloaded" });
      await t.page
        .locator(".pgame-opponent")
        .evaluate((el) => el.scrollIntoView({ block: "center" }));
      await t.page.waitForTimeout(1500);
      await shot(t, "game-opponent", {
        selector: ".pgame-opponent",
        pad: 16,
      });
      await t.context.close();
    }
    // Registration
    {
      const t = await open({});
      await t.page.route(`${origin}/api/player/me*`, (route) =>
        route.fulfill({
          json: JSON.parse(
            swap(
              JSON.stringify({
                csrf: "csrf",
                guildId: "100000000000000002",
                ...mePayload(),
                personId: null,
                numeral: "",
                registered: false,
                registration: {
                  ...registration,
                  name: "",
                  number: "",
                  teamId: null,
                  hollow: null,
                },
              }),
            ),
          ),
        }),
      );
      await go(t, "/profile");
      await t.page.getByRole("button", { name: "Register" }).click();
      const dialog = t.page.getByRole("dialog");
      await dialog.getByLabel("Name").fill("Rae");
      await dialog.getByLabel("Jersey number").fill("9");
      await dialog.getByRole("combobox", { name: "Team" }).click();
      await t.page.getByRole("option", { name: "Ice Owls" }).click();
      await shot(t, "register", {});
      await t.context.close();
    }
  }
}
