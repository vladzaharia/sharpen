// @ts-check
// What the pages of one date read beside Hone+: the league's sheet of that night.

import {
  gamesPayload,
  guildId,
  hero,
  game as sample,
} from "./player-checks/fixture.mjs";
import { payload } from "./player-checks/game.mjs";

/** @import {Harness} from "./hone-browser-fixture.mjs" */

/** The night with its result, the other crest and each goal's period, clock
 * and scorer, in both apps' own reads. Call it after `mockHone`.
 * @param {Harness} t @param {string} origin */
export async function leagueNight({ page, server }, origin) {
  const { id, startsAt, endsAt, opponent } = hero("final", server.now).game;
  const night = { id, startsAt, endsAt, opponent };
  const read = payload("final", server.now);
  const against = [
    { after: 1, period: 1, time: "9:05" },
    { after: 3, period: 2, time: "15:20" },
    { after: 4, period: 3, time: "11:48" },
  ];
  const result = {
    ...read.game.result,
    score: "Won 5–3",
    goalsFor: 5,
    goalsAgainst: 3,
  };
  const row = sample(night.id, server.now, {
    ...night,
    state: "final",
    opponentTeamLogo: "/team-logos/hogs.png",
    result,
  });
  const played = { ...read.played, against };
  const base = { csrf: server.csrf, guildId };
  await page.route(
    (url) => url.origin === origin && url.pathname === "/api/player/games",
    (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get("segment") !== "results")
        return route.fallback();
      const list = gamesPayload("results", server.now, "t1");
      return route.fulfill({
        json: { ...base, ...list, games: [row, ...list.games] },
      });
    },
  );
  await page.route(`${origin}/api/player/games/${night.id}?*`, (route) =>
    route.fulfill({
      json: { ...base, ...read, game: { ...read.game, ...row }, played },
    }),
  );
  const [first] = server.games;
  if (first)
    server.shown.set(night.id, {
      ...first,
      ...night,
      state: "final",
      score: { home: 5, away: 3 },
      goalRows: played.goalRows,
      against,
    });
}
