/** The players' private answers and messages that no drawn page shows. */

import { webUrl } from "../../src/discord-layout";
import { dispatchAlerts } from "../../src/team/alerts";
import { GAME_SQL } from "../../src/team/card";
import { clipMessage } from "../../src/team/coaching/clip-sends";
import {
  type DmGame,
  lineupChangedMessage,
  phoneSetMessage,
} from "../../src/team/dm-messages";
import { queueClaimOutcomes } from "../../src/team/players-discord";
import { quietTimes } from "../../src/team/posts";
import { startAsk } from "../../src/team/sub-asks";
import { guildId } from "../helpers";
import { type Bench, type Out, stored } from "./bench";
import { answers, club, game, typing } from "./club";
import type { Scene } from "./scene";

const GUILD = guildId;
const seed = club(
  "2026-12-16T12:00",
  game(),
  game({
    id: "hawks",
    at: "2026-12-23T21:00",
    opponent: "Fog Hawks",
    rink: "Rink 1",
  }),
  answers({ Hollander: "in", Germaine: "in", Jonesy: "out" }),
);
/** Moreau on the league's sheet for the Ice Owls. */
const listedPlayer = (bench: Bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', '990001', '900001', ?, 1)",
      typing.as("Moreau"),
    );
    sql.exec(
      "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', '990001', '1', '920001', '900001', '8', 1, 1)",
    );
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('ice-owls', 'khl', '990001', '1', '920001', 'test', 1)",
    );
  });

/** Moreau on the league's roster, without the team's Discord role. */
const noRole = async (bench: Bench) => {
  await listedPlayer(bench);
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('Moreau', 'khl', '990001', '900001', 'test', 1)",
    );
    sql.exec(
      "UPDATE team_roles SET role_id = '100000000000000999' WHERE team_id = 'ice-owls'",
    );
    // The Captain holds the team's role, so the ask still reaches them.
    sql.exec(
      "UPDATE profiles SET roles = json_insert(roles, '$[#]', '100000000000000999') WHERE person_id = 'Hollander'",
    );
  });
};

const scene = (title: string, act: (b: Bench) => Promise<unknown>): Scene => ({
  page: "01",
  title: `24b: ${title}`,
  ...stored(seed, async (b) => {
    await b.hold();
    return (await act(b)) as Out | undefined;
  }),
});
/** The newest message that says this: the alarm sends others beside it. */
const saying = (b: Bench, words: string) =>
  b.out.findLast((one) => JSON.stringify(one.message).includes(words));
const press =
  (id: string, who: "Hollander" | "Moreau" = "Hollander") =>
  async (b: Bench) => {
    await b.pressDirect(id, who);
  };
const extras = async (b: Bench) => {
  await b.pressDirect(`tm:game:northshore:gameday:${GUILD}`, "Hollander");
};

export default [
  scene("Find sub", press("tm:game:northshore:find-sub")),
  scene("Sub list", press("tm:game:northshore:sub-list")),
  scene(
    "A request that is gone",
    press(`tm:dm:${GUILD}:gone:sub-accept`, "Moreau"),
  ),
  scene("Sender blocked", async (b) => {
    const id = await b.inServer((core, sql) => {
      sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = 'Gaffney'");
      sql.exec(
        "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES ('ice-owls', 'Gaffney', 'G', 1, 'Hollander', 0) ON CONFLICT DO NOTHING",
      );
      const quiet = quietTimes(core);
      if (!quiet) throw new Error("No quiet times");
      startAsk(
        sql,
        { personId: "Hollander", rank: () => "captain" },
        "northshore",
        { kind: "goalie", mode: "order", personIds: ["Gaffney"], too: false },
        Math.floor(Date.now() / 1000),
        quiet,
      );
      return sql.exec<{ id: string }>("SELECT id FROM sub_asks").one().id;
    });
    await b.alarm();
    await b.pressDirect(`tm:dm:${GUILD}:${id}:sub-block`, "Gaffney");
  }),
  scene("No league players to choose", press("tm:me:-:link", "Moreau")),
  scene("Linked", async (b) => {
    await listedPlayer(b);
    await b.inServer((core) =>
      queueClaimOutcomes(core, [
        {
          personId: "Moreau",
          target: "khl:990001:900001",
          outcome: "linked",
        },
      ]),
    );
    await b.alarm();
    return saying(b, "you are");
  }),
  scene("No games to skip", async (b) => {
    b.at("2027-02-01T12:00");
    await b.pressDirect("tm:me:-:games", "Moreau");
  }),
  scene("Access asked", async (b) => {
    await noRole(b);
    await b.pressDirect("tm:me:ice-owls:ask-access", "Moreau");
  }),
  scene("Access asked, to the Captains", async (b) => {
    await noRole(b);
    await b.pressDirect("tm:me:ice-owls:ask-access", "Moreau");
    await b.inServer((core) =>
      dispatchAlerts(core, Math.floor(Date.now() / 1000)),
    );
    await b.alarm();
    return saying(b, "role in Discord");
  }),
  scene("An old team button", press("tm:me:ice-owls:team")),
  scene("A coaching page", async (b) => {
    await b.inServer((_, sql) =>
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('ice-owls',1,1)",
      ),
    );
    await b.pressDirect("tm:me:ice-owls:train-prep", "Hollander");
  }),
  scene("Test DM sent", press("tm:me:-:testdm", "Moreau")),
  scene("Test DM", async (b) => {
    await b.pressDirect("tm:me:-:testdm", "Moreau");
    await b.alarm();
    return saying(b, "Messages from your teams");
  }),
  scene(
    "A duty that is not theirs",
    press("tm:game:northshore:cant-do-it:beer.0", "Moreau"),
  ),
  scene("Take a message down", async (b) => {
    await b.pressDirect("tm:game:northshore:word", "Hollander");
    await b.submit({ text: typing.text("Bring both jerseys") }, "Hollander");
    await b.pressDirect("tm:game:northshore:words", "Hollander");
    await b.press("Change", "Hollander");
    await b.submit({ keep: "down" }, "Hollander");
    await b.press("Take down", "Hollander");
  }),
  scene("Team news", async (b) => {
    await extras(b);
  }),
  scene("A number that does not pass", async (b) => {
    await b.pressDirect(`tm:dm:${GUILD}:-:phone-change`, "Moreau");
    await b.submit({ phone: "12" }, "Moreau");
  }),
  scene("Room", async (b) => {
    b.at("2026-12-17T18:00");
    await b.pressDirect(`tm:game:northshore:rink-room:${GUILD}`, "Hollander");
  }),
  {
    page: "01",
    title: "24b: Phone number set",
    message: phoneSetMessage(GUILD, "captain", "415 555 0142", "Ice Owls"),
  },
  {
    page: "01",
    title: "24b: A clip",
    message: clipMessage(
      {
        id: "clip",
        habit: "scout0",
        words: "Watch the change here\nShorter next time",
        drawing: null,
      },
      "Hollander",
      GUILD,
      webUrl("/hone", GUILD),
    ),
  },
  {
    page: "01",
    title: "24b: A clip with a drawing",
    message: clipMessage(
      { id: "clip", habit: "scout0", words: "", drawing: "{}" },
      "Hollander",
      GUILD,
      webUrl("/hone", GUILD),
    ),
  },
  {
    page: "01",
    title: "24b: Lineup changed",
    ...stored(seed, async (b) => {
      const message = await b.inServer((_, sql) =>
        lineupChangedMessage(
          sql.exec<DmGame>(`${GAME_SQL} WHERE games.id = 'northshore'`).one(),
          GUILD,
          webUrl("/", GUILD),
          { slot: "line-2-w-1" } as never,
          false,
        ),
      );
      return {
        id: "lineup",
        channel: "",
        message,
        time: 1797451200,
        files: {},
      } as Out;
    }),
  },
] satisfies Scene[];
