/** The ticket through the week, from the seeded club: its posts, and what a player reads after a press. */

import { saveDutiesOn, setDuty } from "../../src/team/duties";
import { cancelGame, editGame, type GameEdit } from "../../src/team/games";
import { savePositions } from "../../src/team/positions";
import { SETTLE_MS } from "../../src/team/ticket/times";
import { outbound } from "../setup";
import { type Bench, type Out, stored } from "./bench";
import {
  answers,
  CHANNELS,
  club,
  crests,
  game,
  type Person,
  TEAM,
} from "./club";
import type { Scene } from "./scene";

type Add = (bench: Bench) => Promise<unknown>;

/** The league has Northshore's crest, so a message about the game can show it. */
const leagueCrest: Add = (bench) =>
  bench.inServer(({ storage }, sql) => {
    sql.exec(
      "UPDATE games SET provider = 'khl', league_ref = '1', season_ref = '1', opponent_ref = '920002' WHERE id = 'northshore'",
    );
    sql.exec(
      "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, logo_hash, seen_at) VALUES ('khl', '1', '1', '920002', 'Northshore', 'northshore', 0)",
    );
    // A league game is asked about only once its season has started.
    sql.exec(
      "INSERT INTO league_seasons (provider, league_ref, season_ref, state, started_at, discovered_at) VALUES ('khl', '1', '1', 'imported', 1, 1)",
    );
    storage.kv.put("league-logo-mime:northshore", "image/png");
  });

/** The last message that carries this game's answer buttons. */
const ticket =
  (id = "northshore") =>
  (bench: Bench) =>
    [...bench.out]
      .reverse()
      .find((out) =>
        JSON.stringify(out.message ?? "").includes(`tm:game:${id}:in`),
      ) as Out;
const card = ticket();
const alarm: Add = (bench) => bench.alarm();
const at =
  (local: string): Add =>
  async (bench) =>
    bench.at(local);
const then =
  (...steps: Add[]): Add =>
  async (bench) => {
    for (const step of steps) await step(bench);
  };
const press =
  (name: string, ...who: Person[]): Add =>
  async (bench) => {
    for (const person of who) await bench.press(name, person);
  };

const keeper: Add = (bench) =>
  bench.inServer((_, sql) => {
    savePositions(sql, "Goldberg", { kind: "goalie" }, "self", "Goldberg");
  });

/** Thursday's game, its card up since 9:00 AM a week before. */
/** An earlier card went first, so the line about reminders is not on this one. */
const up = (...adds: Add[]) =>
  club(
    "2026-11-28T09:00",
    game({ id: "earlier", at: "2026-12-05T21:30" }),
    alarm,
    at("2026-12-10T09:00"),
    game(),
    crests,
    keeper,
    alarm,
    at("2026-12-10T18:10"),
    ...adds,
  );
const show = (seed: Add, pick: (bench: Bench) => Out = card) =>
  stored(seed, async (bench) => pick(bench));
const reply = (bench: Bench) => bench.out.at(-1) as Out;

const MAYBE_JONESY = answers({ Jonesy: "maybe" });
const few = up(
  press("In", "Hollander", "Germaine", "Moreau", "Dolo", "Goldberg"),
  MAYBE_JONESY,
  press("In", "Hollander"),
);
const moreauIn = up(
  press("In", "Moreau"),
  (bench) =>
    bench.inServer((_, sql) => {
      saveDutiesOn(sql, TEAM, ["beer"], Math.floor(Date.now() / 1000));
      setDuty(
        sql,
        { personId: "Hollander", rank: () => "captain" },
        "northshore",
        "beer",
        "Moreau",
        Math.floor(Date.now() / 1000),
      );
    }),
  press("More", "Moreau"),
  press("Add a note", "Moreau"),
);

/** Twelve skaters and a goalie, one spot each taken. */
const limits: Add = (bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO team_game_settings (team_id, max_dressed, goalies, max_skaters) VALUES (?, 16, 1, 12)",
      TEAM,
    );
    const plays: Partial<Record<Person, string>> = {
      Moreau: "C",
      Germaine: "C",
      Jonesy: "C",
      Hollander: "W",
      Dunlop: "W",
      Conway: "W",
      Braden: "W",
      Reed: "W",
      Dolo: "D",
      Shoresy: "D",
      Hitch: "D",
      Mendoza: "D",
    };
    for (const [name, position] of Object.entries(plays))
      savePositions(
        sql,
        name,
        {
          kind: "skater",
          ranking: { C: null, W: null, D: null, [position]: 1 },
          C: null,
          W: null,
          D: null,
          [position]: 1,
        },
        "self",
        name,
      );
    savePositions(sql, "Goldberg", { kind: "goalie" }, "self", "Goldberg");
  });
const THIRTEEN = [
  "Moreau",
  "Germaine",
  "Jonesy",
  "Hollander",
  "Dunlop",
  "Conway",
  "Braden",
  "Reed",
  "Dolo",
  "Shoresy",
  "Hitch",
  "Mendoza",
  "Goldberg",
] as const;
const taken = (id = "northshore") =>
  then(
    press(`tm:game:${id}:in`, ...THIRTEEN),
    press(`tm:game:${id}:out`, "Averman"),
    press(`tm:game:${id}:in`, "Tyler", "Wu"),
  );
const full = (...adds: Add[]) =>
  club(
    "2026-11-28T09:00",
    limits,
    game({ id: "earlier", at: "2026-12-05T21:30" }),
    alarm,
    at("2026-12-10T09:00"),
    game(),
    crests,
    alarm,
    at("2026-12-10T18:10"),
    taken(),
    ...adds,
  );

/** Tuesday's practice, our crest alone. */
const practice = (...adds: Add[]) =>
  club(
    "2026-12-22T09:00",
    game({
      id: "practice",
      at: "2026-12-29T20:15",
      opponent: "",
      rink: "Rink 1",
      kind: "practice",
    }),
    alarm,
    at("2026-12-22T18:10"),
    ...adds,
  );
const pucks = ticket("practice");

/** Discord no longer has the ticket: each edit of it is refused as gone. */
const gone: Add = async () => {
  const real = outbound.getMockImplementation();
  outbound.mockImplementation(async (input, init) =>
    init?.method === "PATCH"
      ? Response.json({ code: 10008, message: "No" }, { status: 404 })
      : (real as NonNullable<typeof real>)(input, init),
  );
};
const later =
  (ms: number): Add =>
  async (bench) => {
    const { vi } = await import("vitest");
    vi.setSystemTime(Date.now() + ms);
    await bench.alarm();
  };

/** A captain changes the game, as the schedule does. */
const edit =
  (change: GameEdit): Add =>
  (bench) =>
    bench.inServer(({ storage }, sql) =>
      storage.transactionSync(() => {
        editGame(
          sql,
          {
            actorId: "captain",
            access: { manager: true },
            rank: () => "captain",
          },
          Math.floor(Date.now() / 1000),
          "northshore",
          change,
        );
      }),
    );

/** The game moves on Monday evening; the ticket is redrawn by the alarm. */
const moved = (date: string, time: string) =>
  up(
    press("In", "Moreau"),
    at("2026-12-14T19:15"),
    edit({ date, time }),
    later(SETTLE_MS),
  );

const scene = (
  page: string,
  title: string,
  build: ReturnType<typeof stored>,
): Scene => ({ page, title, ...build });

export default [
  scene(
    "01",
    "The card arrives",
    show(
      club(
        "2026-11-28T09:00",
        game({ id: "earlier", at: "2026-12-05T21:30", opponent: "Northshore" }),
        alarm,
        at("2026-12-10T09:00"),
        game(),
        crests,
        alarm,
      ),
    ),
  ),
  scene(
    "01",
    "The very first one in a club",
    show(club("2026-12-10T09:00", game(), crests, alarm)),
  ),
  scene("01", "Names fill the card", show(few)),
  scene(
    "01",
    "More, on the card",
    show(
      then(moreauIn, async (bench) => {
        await bench.submit({ note: "Straight from work" }, "Moreau");
        await bench.inServer((_, sql) => {
          sql.exec(
            "INSERT OR REPLACE INTO rosters (game_id, state, published_slots, updated_at) VALUES ('northshore', 'published', ?, 0)",
            JSON.stringify(
              ["Germaine", "Moreau", "Jonesy"].map((personId, at) => ({
                slot: ["L2W1", "L2C", "L2W2"][at],
                personId,
                rankUsed: null,
              })),
            ),
          );
        });
        await bench.press("More", "Moreau");
      }),
      reply,
    ),
  ),
  scene("01", "Change your note", show(moreauIn, reply)),
  scene(
    "01",
    "A suspended player presses In",
    show(
      up(
        (bench) =>
          bench.inServer((_, sql) => {
            sql.exec(
              "INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, note, entered_by, created_at) VALUES ('s1', 'Moreau', ?, 'entered', 'active', '2026-12-01', 2, '', 'Hollander', 0)",
              TEAM,
            );
          }),
        press("In", "Moreau"),
      ),
      reply,
    ),
  ),
  scene(
    "06",
    "Somebody deletes the ticket a second time",
    show(
      up(
        gone,
        press("In", "Moreau"),
        later(SETTLE_MS),
        later(120_000),
        press("In", "Germaine"),
        later(SETTLE_MS),
        later(120_000),
      ),
      (bench) =>
        [...bench.out]
          .reverse()
          .find((out) =>
            JSON.stringify(out.message ?? "").includes("deleted again"),
          ) as Out,
    ),
  ),
  scene("01", "Thirteen in, two waiting", show(full(later(SETTLE_MS)))),
  scene("01", "In, when every spot is taken", show(full(), reply)),
  scene(
    "01",
    "Out or Maybe, when others wait for the spot",
    show(full(press("tm:game:northshore:out", "Reed")), reply),
  ),
  scene(
    "01",
    "A spot opens",
    show(
      full(
        leagueCrest,
        at("2026-12-16T18:10"),
        press("tm:game:northshore:out", "Reed"),
        press("Drop out", "Reed"),
        alarm,
      ),
      (bench) =>
        [...bench.out]
          .reverse()
          .find(
            (out) =>
              !Object.values<string>(CHANNELS).includes(out.channel) &&
              JSON.stringify(out.message ?? "").includes("a spot opened"),
          ) as Out,
    ),
  ),
  scene("01", "Moved", show(moved("2026-12-17", "22:15"))),
  scene("01", "The new date", show(moved("2026-12-20", "21:30"))),
  scene(
    "01",
    "Another rink",
    show(
      up(
        press("In", "Moreau"),
        at("2026-12-14T19:15"),
        edit({ rink: "Rink 4" }),
        press("In", "Germaine"),
        later(SETTLE_MS),
      ),
    ),
  ),
  scene(
    "06",
    "In, on last week's game",
    show(
      up(
        game({ id: "next", at: "2026-12-23T21:00" }),
        (bench) =>
          bench.inServer((_, sql) => {
            sql.exec(
              "UPDATE games SET status = 'final' WHERE id = 'northshore'",
            );
          }),
        press("In", "Moreau"),
      ),
      reply,
    ),
  ),
  scene(
    "06",
    "In, on a cancelled game",
    show(
      up(
        (bench) =>
          bench.inServer((_, sql) => {
            cancelGame(
              sql,
              {
                actorId: "captain",
                access: { manager: true },
                rank: () => "captain",
              },
              Math.floor(Date.now() / 1000),
              "northshore",
            );
          }),
        press("In", "Moreau"),
      ),
      reply,
    ),
  ),
  scene("02", "The card in the channel", show(practice(), pucks)),
  scene(
    "02",
    "Answered",
    show(
      practice(
        press(
          "tm:game:practice:in",
          "Hollander",
          "Germaine",
          "Moreau",
          "Conway",
          "Dolo",
          "Shoresy",
          "Goldberg",
        ),
        press("tm:game:practice:maybe", "Jonesy"),
        press("tm:game:practice:out", "Dunlop"),
      ),
      pucks,
    ),
  ),
  scene(
    "02",
    "Full",
    show(
      club(
        "2026-12-22T09:00",
        limits,
        game({
          id: "practice",
          at: "2026-12-29T20:15",
          opponent: "",
          rink: "Rink 1",
          kind: "practice",
        }),
        alarm,
        at("2026-12-22T18:10"),
        taken("practice"),
        later(SETTLE_MS),
      ),
      pucks,
    ),
  ),
] satisfies Scene[];
