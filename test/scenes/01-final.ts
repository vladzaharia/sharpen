/** The final as the game's own ticket, from the seeded club: the post as it stands after the sheet. */

import { type Bench, type Out, stored } from "./bench";
import { club, crests, game, type Person } from "./club";
import type { Scene } from "./scene";

/** Sheet lines: goals, assists, penalty minutes. */
type Lines = Partial<Record<Person, [number, number, number]>>;
type Result = {
  score: [number, number];
  decided?: "SO";
  lines?: Lines;
  keeper?: [saves: number, shots: number];
  mvp?: Person;
};

const played =
  ({ score, decided, lines = {}, keeper, mvp }: Result) =>
  (bench: Bench) =>
    bench.inServer((_, sql) => {
      const [ours, theirs] = score;
      sql.exec(
        "UPDATE games SET status = 'final', goals_for = ?, goals_against = ?, decided_in = ?, result = ?, result_source = 'league' WHERE id = 'northshore'",
        ours,
        theirs,
        decided ?? null,
        ours > theirs ? "W" : "L",
      );
      const line = (
        person: Person,
        goalie: number,
        [goals, assists, pim]: [number, number, number],
        saves: number | null = null,
        shots: number | null = null,
      ) =>
        sql.exec(
          `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, person_id,
             sheet_name, goals, assists, pim, goalie, saves, shots_against, goals_against, source, sheet_hash, fetched_at)
           VALUES ('team', 'ice-owls', 'northshore', ?, 'ice-owls', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'upload', 'h', 0)`,
          person,
          person,
          person,
          goals,
          assists,
          pim,
          goalie,
          saves,
          shots,
          saves === null || shots === null ? null : shots - saves,
        );
      for (const [person, figures] of Object.entries(lines))
        line(person as Person, 0, figures);
      if (keeper) line("Belchior", 1, [0, 0, 0], ...keeper);
      if (mvp)
        sql.exec(
          "INSERT INTO game_awards (game_id, award, person_id, set_by, set_at, version) VALUES ('northshore', 'mvp', ?, 'Hollander', 0, 0)",
          mvp,
        );
    });

const final = (title: string, result: Result): Scene => ({
  page: "01",
  title,
  ...stored(
    club(
      "2026-12-10T09:00",
      game(),
      crests,
      (bench) => bench.alarm(),
      async (bench) => bench.at("2026-12-17T23:40"),
      played(result),
      async (bench) => {
        await bench.alarm();
        bench.at("2026-12-17T23:45");
        await bench.alarm();
      },
    ),
    async (bench) =>
      [...bench.out].reverse().find((out) => {
        const sent = JSON.stringify(out.message ?? "");
        return sent.includes(":my-stats") && sent.includes("attachment://");
      }) as Out,
  ),
});

/** What one of the final's two buttons answers, to the person who presses it. */
const answerOf = (
  title: string,
  button: string,
  who: Person,
  result: Result,
  goals: readonly [clock: string, period: string, by: Person[]][],
): Scene => ({
  page: "01",
  title,
  ...stored(
    club(
      "2026-12-10T09:00",
      game(),
      crests,
      (bench) => bench.alarm(),
      async (bench) => bench.at("2026-12-17T23:40"),
      played(result),
      (bench) =>
        bench.inServer((_, sql) => {
          goals.forEach(([clock, period, [scorer, first, second]], seq) => {
            sql.exec(
              `INSERT INTO game_goals (provider, league_ref, game_ref, seq, league_team_ref, period, clock, scorer_ref, assist1_ref, assist2_ref, source)
               VALUES ('team', 'ice-owls', 'northshore', ?, 'ice-owls', ?, ?, ?, ?, ?, 'upload')`,
              seq,
              period,
              clock,
              scorer as string,
              first ?? null,
              second ?? null,
            );
          });
        }),
      async (bench) => {
        await bench.alarm();
        bench.at("2026-12-17T23:45");
        await bench.alarm();
        await bench.press(`tm:game:northshore:${button}`, who);
      },
    ),
    async (bench) => bench.out.at(-1) as Out,
  ),
});

/** A question the Captain got by direct message, as it stands. */
const question = (
  title: string,
  words: string,
  when: string,
  ...adds: ((bench: Bench) => Promise<unknown>)[]
): Scene => ({
  page: "01",
  title,
  ...stored(
    club(
      "2026-12-10T09:00",
      game(),
      crests,
      (bench) => bench.alarm(),
      ...adds,
      async (bench) => {
        bench.at(when);
        await bench.alarm();
      },
    ),
    async (bench) =>
      bench.out.findLast((out) =>
        JSON.stringify(out.message ?? "").includes(words),
      ) as Out,
  ),
});

/** The league's score for a game a Captain entered, held for him to settle. */
const another = (bench: Bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "UPDATE games SET result_source = 'ca', result_by = 'Hollander' WHERE id = 'northshore'",
    );
    sql.exec(
      "INSERT INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at, updated_at) VALUES ('r1', 'northshore', 'ice-owls', 'result', 'game:northshore', '', ?, 0, 0)",
      JSON.stringify({
        league: { for: 4, against: 3, decidedIn: "REG", result: "W" },
        yours: { for: 4, against: 2, decidedIn: "REG", result: "W" },
      }),
    );
  });

const drawn: Result = {
  score: [4, 2],
  lines: {
    Moreau: [2, 0, 0],
    Germaine: [1, 2, 0],
    Dolo: [1, 0, 0],
    Jonesy: [0, 1, 0],
    Hollander: [0, 1, 0],
    Shoresy: [0, 0, 4],
    Dunlop: [0, 0, 2],
    Conway: [0, 0, 2],
  },
  keeper: [27, 29],
};
const scoring = [
  ["12:04", "1", ["Moreau", "Germaine"]],
  ["8:51", "2", ["Dolo", "Hollander", "Jonesy"]],
  ["3:40", "3", ["Moreau", "Germaine"]],
  ["0:22", "3", ["Germaine"]],
] satisfies [string, string, Person[]][];

export default [
  question("The score has not come in", "how did it end", "2026-12-17T23:45"),
  question(
    "The MVP",
    "Who was the MVP?",
    "2026-12-17T23:40",
    async (bench) => bench.at("2026-12-17T23:35"),
    played({
      score: [4, 2],
      lines: {
        Moreau: [2, 0, 0],
        Germaine: [1, 2, 0],
        Dolo: [1, 0, 0],
        Jonesy: [0, 1, 0],
        Hollander: [0, 1, 0],
      },
      keeper: [27, 29],
    }),
  ),
  question(
    "The sheet says something else",
    "Which one?",
    "2026-12-18T09:00",
    async (bench) => bench.at("2026-12-17T23:35"),
    played({ score: [4, 2] }),
    another,
  ),
  final("With the sheet and the MVP", {
    score: [4, 2],
    lines: {
      Moreau: [2, 0, 0],
      Germaine: [1, 2, 0],
      Dolo: [1, 0, 0],
      Jonesy: [0, 1, 0],
      Hollander: [0, 1, 0],
      Shoresy: [0, 0, 4],
      Dunlop: [0, 0, 2],
      Conway: [0, 0, 2],
    },
    keeper: [27, 29],
    mvp: "Belchior",
  }),
  final("Lost", {
    score: [2, 4],
    lines: {
      Germaine: [1, 0, 0],
      Hollander: [1, 0, 0],
      Moreau: [0, 1, 0],
      Dunlop: [0, 1, 0],
    },
    keeper: [31, 35],
  }),
  final("Won in a shootout", { score: [3, 2], decided: "SO" }),
  final("Won, before the sheet", { score: [4, 2] }),
  answerOf("My stats, on the card", "my-stats", "Moreau", drawn, scoring),
  answerOf(
    "Game stats, on the card",
    "game-stats",
    "Moreau",
    { ...drawn, mvp: "Moreau" },
    scoring,
  ),
] satisfies Scene[];
