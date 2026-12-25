/** A suspension, to the Captain and to the player: Mendoza sits out two games, Shoresy may sit. */

import {
  type AlertRow,
  alertMessage,
  playedWhileSuspended,
} from "../../src/team/alerts";
import type { SuspensionChange } from "../../src/team/discipline";
import { detectDiscipline } from "../../src/team/discipline-alerts";
import { fogHawks, id, onTeam, WED } from "./03-captain-answers";
import { type Bench, type Out, stored } from "./bench";
import { CHANNELS, club, game, TEAM } from "./club";
import type { Scene } from "./scene";

const team = onTeam("Hollander", "Dolo", "Mendoza", "Shoresy", "Germaine");
const northshore = game({ at: "2026-12-17T21:30" });
const ducks = game({
  id: "ducks",
  at: "2027-01-02T19:45",
  opponent: "Puddle Ducks",
  rink: "Rink 1",
});
const practice = game({
  id: "practice",
  at: "2026-12-22T20:15",
  opponent: "",
  kind: "practice",
});
const next = game({
  id: "jan5",
  at: "2027-01-05T21:00",
  rink: "Rink 2",
});
const games = [northshore, practice, fogHawks, ducks, next];

/** Entered by Hollander on this day, for two games, with four days to appeal. */
const suspended =
  (onDate = "2026-12-18") =>
  (bench: Bench) =>
    bench.inServer((_, sql) => {
      sql.exec(
        "INSERT INTO suspensions (id, person_id, team_id, source, league_key, state, on_date, games, entered_by, created_at) VALUES ('s1', 'Mendoza', ?, 'league', 'k1', 'active', ?, 2, 'Hollander', 0)",
        TEAM,
        onDate,
      );
      sql.exec(
        `INSERT INTO suspension_rules (suspension_id, schema_version, resolved, frozen_at) VALUES ('s1', 1, '{"appeal_days":{"value":{"days":4}}}', 0)`,
      );
    });

const penalty =
  (
    personId: string | null,
    infraction: string,
    period: string,
    clock: string,
  ) =>
  (bench: Bench) =>
    bench.inServer((_, sql) => {
      sql.exec(
        "INSERT INTO penalties (id, game_id, team_id, person_id, sheet_name, period, clock, infraction, seconds, class, source, pim_mismatch, entered_by, created_at) VALUES ('pen', 'northshore', ?, ?, ?, ?, ?, ?, 300, 'major', 'league', 0, 'test', unixepoch())",
        TEAM,
        personId,
        personId ? "" : "A. Reilly",
        period,
        clock,
        infraction,
      );
    });

const event =
  (personId: string, warning: string | null, suspensionId: string | null) =>
  (bench: Bench) =>
    bench.inServer((_, sql) => {
      sql.exec(
        `INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, minimum, basis, warning, suspension_id, opened_at) VALUES ('e1', 'major', ?, ?, 'northshore', '2026-12-17', 1, 1, '{"penalties":["pen"]}', ?, ?, 0)`,
        personId,
        TEAM,
        warning,
        suspensionId,
      );
    });

const onTheLines = async (bench: Bench) => {
  await bench.pressDirect(id("lineup"), "Hollander");
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT OR REPLACE INTO roster_slots (game_id, slot, person_id, position, line, rank_used) VALUES (?, 'L1C', 'Mendoza', 'C', 1, 1)",
      WED,
    );
  });
};

/** Where the Captains' alerts are posted. */
const captains = (bench: Bench) =>
  bench.inServer(({ storage }) => {
    storage.kv.put("settings", {
      ...storage.kv.get<object>("settings"),
      team: {
        captainsChannelId: CHANNELS.captains,
        quietStart: "22:00",
        quietEnd: "08:00",
      },
    });
  });

/** The open alerts as the Captains' thread carries them, with their controls. */
const posted = async (bench: Bench) => {
  const alerts = await bench.inServer((core, sql) =>
    sql
      .exec<AlertRow>("SELECT * FROM ca_alerts WHERE resolved_at IS NULL")
      .toArray()
      .map((alert) => alertMessage(core, alert, false)),
  );
  for (const [n, message] of alerts.entries())
    bench.out.push({
      id: String(n + 1),
      channel: CHANNELS.captains,
      message,
      time: Math.floor(Date.now() / 1000),
      files: {},
    });
};

/** The tick that finds what there is to say, and sends it. */
const told = async (bench: Bench) => {
  bench.out.length = 0;
  await bench.inServer((core) =>
    detectDiscipline(core, Math.floor(Date.now() / 1000)),
  );
  await bench.alarm();
  await posted(bench);
};
/** The newest message with these words. */
const newest = (bench: Bench, words: string) =>
  [...bench.out]
    .reverse()
    .find((out) => JSON.stringify(out.message).includes(words)) ??
  missing(words);
const missing = (words: string): never => {
  throw new Error(`No message says "${words}"`);
};

const scene = (
  page: string,
  title: string,
  at: string,
  seeds: ((bench: Bench) => Promise<unknown>)[],
  act: (bench: Bench) => Promise<Out | undefined | void>,
): Scene => ({
  page,
  title,
  ...stored(club(at, team, captains, ...games, ...seeds), act),
});

const captain = [suspended(), penalty("Mendoza", "Match penalty", "3", "4:40")];

const scenes: Scene[] = [
  scene(
    "03",
    "Suspended, and on the lines",
    "2026-12-18T14:00",
    [...captain, event("Mendoza", null, "s1")],
    async (bench) => {
      await onTheLines(bench);
      await told(bench);
      return newest(bench, "Mendoza is suspended");
    },
  ),
  scene(
    "03",
    "It may come",
    "2026-12-21T09:10",
    [
      penalty("Shoresy", "Boarding", "3", "4:40"),
      event("Shoresy", "open", null),
    ],
    async (bench) => {
      await told(bench);
      return newest(bench, "may miss");
    },
  ),
  scene(
    "03",
    "Add suspension",
    "2026-12-21T09:12",
    [
      penalty("Shoresy", "Boarding", "3", "4:40"),
      event("Shoresy", "open", null),
    ],
    async (bench) => {
      await told(bench);
      await bench.press("Add suspension", "Hollander");
    },
  ),
  scene(
    "03",
    "A penalty without a name",
    "2026-12-18T10:05",
    [penalty(null, "Boarding", "3", "4:40")],
    async (bench) => {
      await told(bench);
      return newest(bench, "nobody here matches");
    },
  ),
  scene(
    "03",
    "The appeal",
    "2026-12-21T17:00",
    [suspended()],
    async (bench) => {
      await told(bench);
      return newest(bench, "appeal is due");
    },
  ),
  scene(
    "03",
    "He played all the same",
    "2026-12-24T09:00",
    [suspended()],
    async (bench) => {
      bench.out.length = 0;
      await bench.inServer((_, sql) => {
        const suspension = sql
          .exec("SELECT * FROM suspensions WHERE id = 's1'")
          .one();
        playedWhileSuspended(sql, {
          kind: "served",
          suspension,
          before: null,
          actorId: "test",
          gameId: WED,
          served: { before: "served", after: "not-served" },
        } as unknown as SuspensionChange);
      });
      await posted(bench);
      return newest(bench, "while suspended");
    },
  ),
  scene("02", "Suspended", "2026-12-18T14:00", [suspended()], async (bench) => {
    await told(bench);
    return newest(bench, "are suspended");
  }),
  scene(
    "02",
    "The appeal is noted",
    "2026-12-18T14:10",
    [suspended()],
    async (bench) => {
      await told(bench);
      await bench.press("I sent an appeal", "Mendoza");
      return newest(bench, "appeal is noted");
    },
  ),
  scene("02", "Served", "2027-01-03T09:00", [suspended()], async (bench) => {
    await bench.inServer((_, sql) => {
      sql.exec("UPDATE suspensions SET games = 1 WHERE id = 's1'");
      sql.exec(
        "INSERT INTO suspension_games (person_id, game_id, suspension_id, state, source, marked_by, marked_at) VALUES ('Mendoza', 'northshore', 's1', 'served', 'system', 'test', 0)",
      );
    });
    await told(bench);
    return newest(bench, "suspension is over");
  }),
  scene(
    "06",
    "Somebody was faster: Putting an alert away",
    "2026-12-18T14:00",
    [...captain, event("Shoresy", "open", null)],
    async (bench) => {
      await told(bench);
      await bench.press("Not suspended", "Dolo");
    },
  ),
];

export default scenes;
