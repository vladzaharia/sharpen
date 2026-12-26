import { joinMessage } from "../../src/team/join-post";
import { answerJoin } from "../../src/team/join-requests";
import { type Bench, clock, stored } from "./bench";
import { CHANNELS, club, game, PEOPLE } from "./club";
import { noTeam } from "./no-team";
import type { Scene } from "./scene";

/** Reed has asked to join, a moment ago. */
const asked = async (bench: Bench) => {
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT OR IGNORE INTO members (id, name) VALUES (?, 'Reed')",
      PEOPLE.Reed.id,
    );
    sql.exec("DELETE FROM team_players WHERE person_id = 'Reed'");
    sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = 'Reed'");
    sql.exec(
      "INSERT INTO join_requests (id, person_id, team_id, asked_at) VALUES ('j1', 'Reed', 'ice-owls', ?)",
      clock("2026-12-16T12:14"),
    );
  });
};

/** The one message in the Captains' room, as it stands. */
const shown = async (bench: Bench) => ({
  id: "join",
  channel: CHANNELS.captains,
  message: (await bench.inServer((core) => joinMessage(core, "j1"))) as never,
  time: clock("2026-12-16T12:14"),
  files: {},
});

export default [
  {
    page: "06",
    title: "The same question, in #captains",
    ...stored(club("2026-12-16T12:14", asked), shown),
  },
  {
    page: "06",
    title: "Or: Not one of us",
    ...stored(club("2026-12-16T12:31", asked), async (bench) => {
      await bench.inServer((_, sql) => {
        sql.exec(
          "INSERT OR IGNORE INTO members (id, name) VALUES (?, 'Hollander')",
          PEOPLE.Hollander.id,
        );
      });
      await bench.inServer((core) =>
        answerJoin(
          core,
          {
            access: { manager: true },
            actorId: PEOPLE.Hollander.id,
            rank: () => null,
          },
          { id: "j1", accept: false },
          clock("2026-12-16T12:31"),
        ),
      );
      return shown(bench);
    }),
  },
  {
    page: "06",
    title: "Reed presses In. Nobody knows him yet",
    ...stored(club("2026-12-16T12:10", game(), noTeam), async (bench) => {
      await bench.pressDirect("tm:game:northshore:in", "Reed");
    }),
  },
  {
    page: "06",
    title: "Until they answer",
    ...stored(club("2026-12-16T12:14", game(), noTeam), async (bench) => {
      await bench.pressDirect("tm:join:-:ask", "Reed");
    }),
  },
  {
    page: "06",
    title: "Hollander says yes",
    ...stored(club("2026-12-16T12:14", game(), noTeam), async (bench) => {
      await bench.pressDirect("tm:join:-:ask", "Reed");
      await bench.alarm();
      const id = await bench.inServer(
        (_, sql) =>
          sql.exec<{ id: string }>("SELECT id FROM join_requests").one().id,
      );
      bench.at("2026-12-16T12:31");
      await bench.pressDirect(`tm:join:${id}:accept`, "Hollander");
      await bench.alarm(3);
      return bench.out.findLast(
        (one) =>
          one.reader === "Reed" &&
          JSON.stringify(one.message).includes("welcome"),
      );
    }),
  },
] satisfies Scene[];
