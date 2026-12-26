/** The Captain's and managers' answers and notices that no drawn scene reaches. */

import { leagueAlert } from "../../src/team/league/alerts";
import { seasonAlertMessage } from "../../src/team/season";
import { type Bench, stored } from "./bench";
import { answers, CHANNELS, club, game, TEAM } from "./club";
import type { Scene } from "./scene";

const seeded = club(
  "2026-12-15T18:00",
  game(),
  answers({ Hollander: "in", Shoresy: "in", Hitch: "in", Averman: "maybe" }),
);

const press = (title: string, action: string, ...adds: (typeof linked)[]) => ({
  page: "03",
  title,
  ...stored(seeded, async (b) => {
    for (const add of adds) await add(b);
    await b.pressDirect(`tm:game:northshore:${action}`, "Hollander");
  }),
});

const linked = (b: Bench) =>
  b.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '1', '1', '1', 'test', 0)",
      TEAM,
    );
  });

const cancelled = (b: Bench) =>
  b.inServer((_, sql) => {
    sql.exec("UPDATE games SET status = 'cancelled' WHERE id = 'northshore'");
  });

/** A notice as its channel carries it. */
const posted = async (b: Bench, render: Parameters<Bench["inServer"]>[0]) => {
  const message = await b.inServer(render);
  b.out.push({
    id: "1",
    channel: CHANNELS.captains,
    message: message as never,
    time: Math.floor(Date.now() / 1000),
    files: {},
  });
};

const league = (title: string, id: string, subject: string, link = false) => ({
  page: "03",
  title,
  ...stored(seeded, async (b) => {
    if (link) await linked(b);
    await b.inServer((_, sql) => {
      sql.exec(
        "INSERT INTO posts (id,kind,channel_id,expires_at,publish_at,next_attempt,module,subject) VALUES (?,'league.alert',?,?,0,0,'team',?)",
        id,
        CHANNELS.captains,
        Math.floor(Date.now() / 1000) + 86400,
        subject,
      );
    });
    await posted(b, (core) => leagueAlert.render(core, { id } as never));
  }),
});

export default [
  press("24: the Captain's game", "game"),
  press("24: a game called off", "manage", cancelled),
  press("24: an old settings button", "settings"),
  press("24: sync now", "sync", linked),
  league(
    "24: the sync has ended",
    "league:failed:ice-owls:1",
    `failed:${TEAM}`,
  ),
  league("24: fetching stopped", "league:stopped:khl:refused:1765000000", "x"),
  {
    page: "03",
    title: "24: a season to start",
    ...stored(seeded, async (b) => {
      await linked(b);
      await b.inServer((_, sql) => {
        sql.exec(
          "INSERT INTO league_seasons (provider,league_ref,season_ref,name,discovered_at,first_game_at) VALUES ('khl','1','S2','Winter 2027',?,?)",
          Math.floor(Date.now() / 1000),
          Math.floor(Date.now() / 1000) + 14 * 86400,
        );
      });
      await posted(b, (core) => seasonAlertMessage(core, "season:khl:1:S2"));
    }),
  },
] satisfies Scene[];
