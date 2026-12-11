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
/** Tuesday, December 15, 2026, 9:30 PM: two days before the Northshore game, so every list reads the same time. */
const week = Date.UTC(2026, 11, 16, 5, 30, 0) / 1000;

/** The fixture's own names, swapped for the cast on the way out of the mock. */
const words = [
  ["Blue Team", "Ice Owls"],
  ["Purple Team", "Barn Owls"],
  ["Kim Lee", "Kim"],
  ["Ice Hogs", "Northshore"],
  ["Iceplex Rink 2", "Kirkland, Rink 2"],
  ["Iceplex Rink 1", "Kirkland, Rink 1"],
  ["Iceplex", "Kirkland"],
  ["Hawks", "Fog Hawks"],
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
const renamed = (page) => ({
  route: (url, handler) =>
    page.route(url, (route, request) =>
      handler(
        new Proxy(route, {
          get: (target, key) =>
            key === "fulfill"
              ? (options) =>
                  target.fulfill(
                    options?.json
                      ? {
                          ...options,
                          json: JSON.parse(swap(JSON.stringify(options.json))),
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
      state.sharpening ??= sharpeningPayload(now);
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
      // The Sharpening rows put plain text in the facts line, whose first fact would sit in the clipped gutter.
      if (path === "/sharpening")
        await t.page.addStyleTag({
          content:
            ".player-facts{clip-path:none!important;margin-inline-start:0!important}",
        });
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
      ["profile", "/profile", { meFields: { stats } }, {}],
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
        startsAt: week + 2 * 86400,
        endsAt: week + 2 * 86400 + 3600,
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
      await t.page.route(`${origin}/api/player/games/*`, (route) =>
        route.fulfill({
          json: {
            csrf: "csrf",
            guildId: "100000000000000002",
            now: week,
            game: g,
            hero: {
              ...hero("week", week),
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
                  seat("p4", "Moe", "88", "W"),
                  seat("p5", "Bo", "12", "W"),
                  seat("p6", "Rae", "9", "W"),
                ]),
                rows("D", [
                  seat("p7", "Ola", "2", "D"),
                  seat("p8", "Tay", "44", "D"),
                  seat("p9", "Gus", "55", "D", { sub: true }),
                  seat("p10", "Lu", "27", "D"),
                ]),
                rows("waitlist", [seat("p11", "Jo", "14", "W", { place: 1 })]),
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
          },
        }),
      );
      await go(t, "/games");
      await t.page.getByText("Northshore").first().click();
      await t.page.waitForTimeout(2000);
      await shot(t, "game", { fit: true });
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
