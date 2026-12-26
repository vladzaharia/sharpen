/** What a Captains' thread carries, and the notices that no drawn scene reaches. */

import {
  ALERT_POSTS,
  type AlertRow,
  alertMessage,
  raiseAlert,
} from "../../src/team/alerts";
import { forgetHandoversOf } from "../../src/team/captain/handover";
import { detectDiscipline } from "../../src/team/discipline-alerts";
import { quietTimes } from "../../src/team/posts";
import { startAsk } from "../../src/team/sub-asks";
import { tellClash } from "../../src/team/sub-messages";
import { hand, monday } from "./03-captain-handover";
import { type Bench, clock, stored } from "./bench";
import { answers, CHANNELS, club, game, PEOPLE, TEAM } from "./club";
import type { Scene } from "./scene";

const seeded = club(
  "2026-12-15T18:00",
  game(),
  answers({ Hollander: "in", Shoresy: "in", Hitch: "in", Averman: "maybe" }),
);

/** A message as the thread carries it. */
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

const scene = (title: string, act: (b: Bench) => Promise<unknown>): Scene => ({
  page: "03",
  title: `Thread: ${title}`,
  ...stored(seeded, async (b) => {
    await act(b);
  }),
});

const raised = (
  kind: AlertRow["kind"],
  title: string,
  lines: string[],
  solved = false,
) =>
  scene(solved ? `${title}, taken care of` : title, (b) =>
    posted(b, (core, sql) => {
      const now = Math.floor(Date.now() / 1000);
      const { id } = raiseAlert(core, {
        kind,
        teamId: TEAM,
        gameId: "northshore",
        title: `${title} · vs Northshore`,
        lines,
        mention: false,
        now,
      });
      if (solved)
        sql.exec(
          "UPDATE ca_alerts SET claimed_by = 'Dolo', claimed_at = ?, resolved_at = ? WHERE id = ?",
          now,
          now,
          id,
        );
      const alert = sql
        .exec<AlertRow>("SELECT * FROM ca_alerts WHERE id = ?", id)
        .one();
      return alertMessage(core, alert, false);
    }),
  );

const state = (title: string, status: string) =>
  scene(title, (b) =>
    posted(b, (core, sql) => {
      sql.exec("UPDATE games SET status = ? WHERE id = 'northshore'", status);
      return ALERT_POSTS["ca-status"].render(core, {
        id: "ca:northshore:status",
      } as never);
    }),
  );

export default [
  raised("goalie-out", "Goalie out", ["Belchior can't play"]),
  raised("below-start", "Below 9 players", ["3 are in, and 5 have to answer"]),
  raised("goalie-out", "Goalie out", ["Belchior can't play"], true),
  state("the game's ticket", "scheduled"),
  state("the game is called off", "cancelled"),
  scene("it has moved", (b) =>
    posted(b, (core) =>
      ALERT_POSTS["ca-moved"].render(core, {
        id: `camoved:${TEAM}:${CHANNELS.captains}`,
      } as never),
    ),
  ),
  scene("three penalties in a game", async (b) => {
    await b.inServer((core, sql) => {
      sql.exec(
        `INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, minimum, basis, warning, suspension_id, opened_at) VALUES ('e1', 'three-penalty', 'Shoresy', ?, 'northshore', '2026-12-15', 3, 1, '{"penalties":[]}', 'open', NULL, 0)`,
        TEAM,
      );
      detectDiscipline(core, Math.floor(Date.now() / 1000));
    });
    await posted(b, (core, sql) =>
      alertMessage(
        core,
        sql
          .exec<AlertRow>("SELECT * FROM ca_alerts WHERE kind = 'suspension'")
          .one(),
        false,
      ),
    );
  }),
  {
    page: "03",
    title: "You hear first again",
    ...stored(monday, async (b) => {
      await hand(b);
      await b.inServer((core, sql) => {
        const to = sql
          .exec<{ to_person: string }>(
            "SELECT to_person FROM captain_handovers",
          )
          .one().to_person;
        forgetHandoversOf(core, to);
      });
      await b.alarm();
    }),
  },
  {
    page: "03",
    title: "The sub's game has moved",
    ...stored(seeded, async (b) => {
      await b.inServer((core, sql) => {
        sql.exec(
          "UPDATE profiles SET roles = '[]' WHERE person_id = 'Gaffney'",
        );
        sql.exec(
          "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, 'Gaffney', 'G', 1, 'Hollander', 0) ON CONFLICT DO NOTHING",
          TEAM,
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
      });
      await b.alarm();
      await b.inServer((core, sql) => {
        sql.exec(
          "UPDATE games SET previous_starts_at = starts_at, starts_at = ?, moved_at = unixepoch() WHERE id = 'northshore'",
          clock("2026-12-17T22:45"),
        );
        const ask = sql
          .exec<{ ask_id: string; person_id: string }>(
            "SELECT ask_id, person_id FROM sub_ask_people LIMIT 1",
          )
          .one();
        tellClash(
          core,
          ask.ask_id,
          PEOPLE[ask.person_id as keyof typeof PEOPLE].id,
        );
      });
      await b.alarm();
    }),
  },
] satisfies Scene[];
