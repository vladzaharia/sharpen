/** Tonight's ticket, from the seeded club: the day's second post in each of its states, and what a press on it answers. */

import { saveDutiesOn, setDuty } from "../../src/team/duties";
import { savePositions } from "../../src/team/positions";
import { refreshRoom } from "../../src/team/rink/room";
import { type Bench, clock, type Out, stored } from "./bench";
import { CHANNELS, club, crests, game, type Person, TEAM } from "./club";
import type { Scene } from "./scene";

type Add = (bench: Bench) => Promise<unknown>;

const alarm: Add = (bench) => bench.alarm();
const at =
  (local: string): Add =>
  async (bench) =>
    bench.at(local);
const press =
  (name: string, ...who: Person[]): Add =>
  async (bench) => {
    for (const person of who) await bench.press(name, person);
  };
const SKATERS = [
  "Moreau",
  "Germaine",
  "Jonesy",
  "Hollander",
  "Dunlop",
  "Conway",
  "Dolo",
  "Shoresy",
  "Hitch",
] as const;

/** Thursday's card up a week before, who is in, and what the scene adds before noon of the day. */
/** A rink the server has a guide for, so that "Rink guide" stands where it is drawn. */
const RINK = "Iceplex, Rink 2";
const week = (...adds: Add[]) =>
  [
    "2026-12-10T09:00",
    game({ rink: RINK }),
    crests,
    alarm,
    at("2026-12-10T18:10"),
    ...adds,
  ] as const;
const noon =
  (...adds: Add[]): Add =>
  async (bench) => {
    await bench.at("2026-12-17T12:00");
    await bench.alarm();
    for (const add of adds) await add(bench);
  };
const up = (before: Add[], ...after: Add[]) => {
  const [when, ...seed] = week(...before);
  return club(when, ...seed, noon(...after));
};

const goalie: Add = (bench) =>
  bench.inServer((_, sql) => {
    savePositions(sql, "Goldberg", { kind: "goalie" }, "self", "Goldberg");
  });
const everyone = press("tm:game:northshore:in", ...SKATERS, "Goldberg");
const lines: Add = (bench) =>
  bench.inServer((_, sql) => {
    const slots = [
      ["L1W1", "Hollander"],
      ["L1C", "Moreau"],
      ["L1W2", "Dunlop"],
      ["L2W1", "Conway"],
      ["L2C", "Germaine"],
      ["L2W2", "Jonesy"],
      ["P1L", "Dolo"],
      ["P1R", "Shoresy"],
      ["P2L", "Hitch"],
      ["G1", "Goldberg"],
    ].map(([slot, personId]) => ({ slot, personId, rankUsed: 1 }));
    sql.exec(
      "INSERT OR REPLACE INTO rosters (game_id, state, published_at, published_slots, published_revision, updated_at) VALUES ('northshore', 'published', ?, ?, 0, 0)",
      clock("2026-12-16T18:00"),
      JSON.stringify(slots),
    );
  });
const beer: Add = (bench) =>
  bench.inServer((_, sql) => {
    const now = Math.floor(Date.now() / 1000);
    saveDutiesOn(sql, TEAM, ["beer"], now);
    setDuty(
      sql,
      { personId: "Hollander", rank: () => "captain" },
      "northshore",
      "beer",
      "Moreau",
      now,
    );
  });
/** The club needs a goalie, and its goalie has dropped. */
const dropped: Add = (bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "INSERT OR REPLACE INTO team_game_settings (team_id, goalies, min_dressed) VALUES (?, 1, 0)",
      TEAM,
    );
    sql.exec(
      "UPDATE availability SET status = 'out' WHERE game_id = 'northshore' AND person_id = 'Goldberg'",
    );
    refreshRoom(sql, "northshore");
  });
/** Moreau is in, and twenty minutes behind. */
const behind: Add = (bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "UPDATE availability SET timing = 'late', running_late_minutes = 20, running_late_at = 1 WHERE game_id = 'northshore' AND person_id = 'Moreau'",
    );
  });
const room =
  (label: string, gameId = "northshore"): Add =>
  (bench) =>
    bench.inServer((_, sql) => {
      sql.exec(
        "UPDATE games SET locker_room = ?, locker_by = 'person' WHERE id = ?",
        label,
        gameId,
      );
      refreshRoom(sql, gameId);
    });
/** Pucks on Moreau, and the plan Hollander saved for Tuesday. */
const planned: Add = (bench) =>
  bench.inServer((_, sql) => {
    const now = Math.floor(Date.now() / 1000);
    saveDutiesOn(sql, TEAM, ["pucks"], now);
    setDuty(
      sql,
      { personId: "Hollander", rank: () => "captain" },
      "practice",
      "pucks",
      "Moreau",
      now,
    );
    sql.exec(
      `INSERT INTO hone_skates (id,team_id,owner,owner_person,staff,plan,at)
       SELECT 'tuesday', ?1, discord_id, person_id, 1, ?2, 0
       FROM profiles WHERE person_id='Hollander'`,
      TEAM,
      JSON.stringify({ on: clock("2026-12-29T20:15"), drills: [0, 1, 2] }),
    );
    sql.exec("INSERT INTO hone_skaters VALUES ('tuesday','Moreau')");
  });
/** A sub goalie who was asked and said yes. */
const cole: Add = (bench) =>
  bench.inServer((_, sql) => {
    savePositions(sql, "Belchior", { kind: "goalie" }, "self", "Belchior");
    sql.exec(
      "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at) VALUES ('a1', 'northshore', 'goalie', 'all', 'filled', 'Hollander', 0)",
    );
    sql.exec(
      "INSERT INTO sub_ask_people (ask_id, person_id, seq, state) VALUES ('a1', 'Belchior', 0, 'accepted')",
    );
    sql.exec(
      "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES ('northshore', 'Belchior', 'in', 'card', 'Belchior', 1, 1)",
    );
  });

/** The channel as it stands: each message once, at its latest. */
const posted = (bench: Bench) => [
  ...new Map(
    bench.out
      .filter(
        (out) =>
          !out.private && !out.form && out.channel === CHANNELS["ice-owls"],
      )
      .map((out) => [out.id, out]),
  ).values(),
];
/** The line the first ticket shrank to, and the day's second ticket below it. */
const both = async (bench: Bench) => posted(bench);
const second = async (bench: Bench) => posted(bench).at(-1) as Out;
const reply = async (bench: Bench) => bench.out.at(-1) as Out;
/** The latest direct message Moreau has. */
const direct = async (bench: Bench) =>
  bench.out.findLast((out) => out.reader === "Moreau" && !out.private) as Out;
const later =
  (local: string, ...adds: Add[]): Add =>
  async (bench) => {
    bench.at(local);
    for (const add of adds) await add(bench);
    await bench.alarm();
  };

const lined = (...after: Add[]) =>
  up([goalie, everyone, lines, beer], ...after);
const scene = (
  page: string,
  title: string,
  seed: Add,
  show: (bench: Bench) => Promise<Out | Out[]> = second,
): Scene => ({ page, title, ...stored(seed, show) });

/** Tuesday's practice, its card up a week before and its room not yet known. */
const practice = (...after: Add[]) =>
  club(
    "2026-12-22T09:00",
    game({
      id: "practice",
      at: "2026-12-29T20:15",
      kind: "practice",
      opponent: "",
      rink: RINK,
    }),
    alarm,
    at("2026-12-22T18:10"),
    press("tm:game:practice:in", ...SKATERS),
    later("2026-12-29T12:00"),
    ...after,
  );

export default [
  scene(
    "01",
    "A second ticket for the day, with the lines",
    lined(crests),
    both,
  ),
  scene(
    "01",
    "The same without lines, two spots open",
    up([
      (bench) =>
        bench.inServer((_, sql) => {
          sql.exec(
            "INSERT INTO team_game_settings (team_id, max_dressed, goalies, max_skaters) VALUES (?, 16, 1, 11)",
            TEAM,
          );
          for (const [names, at] of [
            [
              ["Hollander", "Germaine", "Moreau", "Dunlop", "Jonesy", "Conway"],
              "W",
            ],
            [["Dolo", "Shoresy", "Hitch"], "D"],
          ] as const)
            for (const name of names)
              savePositions(
                sql,
                name,
                { kind: "skater", C: null, W: null, D: null, [at]: 1 },
                "self",
                name,
              );
        }),
      goalie,
      everyone,
    ]),
  ),
  scene(
    "01",
    "The team sees the hole",
    lined(later("2026-12-17T16:51", dropped)),
  ),
  scene(
    "01",
    "The hole is filled",
    lined(later("2026-12-17T16:51", dropped), later("2026-12-17T17:07", cole)),
  ),
  scene(
    "01",
    "A team-mate knows a goalie",
    lined(
      later("2026-12-17T16:51", dropped),
      press("tm:game:northshore:know", "Jonesy"),
    ),
    reply,
  ),
  scene(
    "01",
    "Marta is not on Discord",
    lined(
      later("2026-12-17T16:51", dropped),
      press("tm:game:northshore:know", "Jonesy"),
      async (bench) => {
        await bench.submit({ name: "Marta", reach: "555 0134" }, "Jonesy");
        await bench.alarm();
      },
    ),
    reply,
  ),
  scene(
    "01",
    "The room is on the card",
    lined(later("2026-12-17T20:00", behind, room("3"))),
  ),
  scene("01", "Started", lined(later("2026-12-17T21:30"))),
  scene(
    "01",
    "Running late",
    lined(at("2026-12-17T20:40"), press("tm:game:northshore:late", "Moreau")),
    reply,
  ),
  scene(
    "01",
    "Can't make it, from a line",
    lined(press("tm:game:northshore:out", "Moreau")),
    async (bench) => [await second(bench), await reply(bench)],
  ),
  scene(
    "01",
    "Running late, answered",
    lined(
      at("2026-12-17T20:40"),
      press("tm:game:northshore:late", "Moreau"),
      async (bench) => bench.submit({ minutes: "20" }, "Moreau"),
    ),
    reply,
  ),
  scene(
    "01",
    "Late, without an answer first",
    lined(async (bench) => {
      bench.at("2026-12-17T20:40");
      await bench.press("tm:game:northshore:late", "Mendoza");
    }),
    reply,
  ),
  scene(
    "01",
    "Too late for an answer",
    lined(later("2026-12-17T21:30"), press("tm:game:northshore:in", "Mendoza")),
    reply,
  ),
  scene(
    "01",
    "Tell the Captain I'm here",
    lined(
      later("2026-12-17T21:30"),
      press("tm:game:northshore:in", "Mendoza"),
      async (bench) => {
        await bench.press("tm:game:northshore:here", "Mendoza");
        await bench.alarm();
      },
    ),
    async (bench) => bench.out.slice(-2),
  ),
  scene("02", "Tonight", practice(), both),
  scene(
    "02",
    "The room is known",
    practice(later("2026-12-29T19:20", room("3", "practice"))),
  ),
  scene(
    "01",
    "Your night",
    lined(room("3"), later("2026-12-17T20:00")),
    direct,
  ),
  scene(
    "01",
    "The room changes",
    lined(
      room("3"),
      later("2026-12-17T20:00"),
      later("2026-12-17T21:02", room("5")),
      later("2026-12-17T21:05"),
    ),
    direct,
  ),
  scene(
    "02",
    "Your night",
    practice(planned, later("2026-12-29T18:45", room("3", "practice"))),
    direct,
  ),
] satisfies Scene[];
