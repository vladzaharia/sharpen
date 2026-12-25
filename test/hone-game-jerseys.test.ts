import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { InputError } from "../src/errors";
import { lifecycle, videoOptions } from "../src/team/coaching/jobs";
import type { Runtime } from "../src/team/coaching/resources";
import { reviewOrder } from "../src/team/coaching/review-order";
import type { RunRequest } from "../src/team/coaching/video-api";
import { teamModule } from "../src/team/module";
import { forget } from "../src/team/smartmatch/store";
import { guildId, userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const now = Date.UTC(2030, 0, 20, 12) / 1000;
const actor = {
  guildId,
  userId,
  teamId: "t",
  now,
  staff: true,
  admin: false,
  review: false,
};
const runtime: Runtime = {
  HONE_PROCESSING: "on",
  HONE_VIDEO_POLICY: JSON.stringify([
    {
      guildId,
      teamId: "t",
      month: "2030-01",
      verified: true,
      fixedMicros: 0,
      subscriptionMicros: 0,
      perGameMicros: 10000,
      perDownloadMicros: 2000,
      perFeedHourMicros: 400000,
      perIngestMicros: 5000,
      perAttemptMicros: 2_440_000,
      openaiMicros: 50000000,
      anthropicMicros: 50000000,
      footageMinutes: 480,
      downloads: 12,
      downloadMinutes: 360,
    },
  ]),
  HONE_LIVEBARN_EMAIL: "test-only@example.invalid",
  HONE_LIVEBARN_PASSWORD: "test-only-password",
  HONE_OPENAI_API_KEY: "test-only",
};
const run = <T>(fn: (sql: SqlStorage, storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, { storage }) => fn(storage.sql, storage));
const players = (sql: SqlStorage, id = "game") =>
  videoOptions(sql, actor, runtime).games.find((g) => g.id === id)?.players;
const zero = { personId: "t-a", number: "0", role: "skater" };
const goalie = { personId: "t-b", number: "18", role: "goalie" };
const extra = { personId: "t-c", number: "42", role: "skater" };

function register(
  sql: SqlStorage,
  ref: string,
  number: string,
  team = "mine-t",
) {
  sql.exec(
    `INSERT INTO league_roster(provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,first_seen,last_seen)
    VALUES('p','l','s',?,?,?,1,1)`,
    team,
    ref,
    number,
  );
}
function publish(sql: SqlStorage, slots: string[], game = "game") {
  sql.exec(
    "UPDATE rosters SET published_slots=? WHERE game_id=?",
    JSON.stringify(
      slots.map((slot, i) => ({ slot, personId: `t-${"abcd"[i]}` })),
    ),
    game,
  );
}
function attendance(sql: SqlStorage, status: string) {
  sql.exec(
    `INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES('game','t-a',?,'roll-call','test',1)`,
    status,
  );
}
function sheet(
  sql: SqlStorage,
  player: string,
  number: string,
  inGoal = false,
  club = "mine-t",
) {
  sql.exec(
    `INSERT INTO game_player_stats(provider,league_ref,game_ref,player_ref,league_team_ref,sheet_name,sheet_number,goalie,source,sheet_hash,fetched_at)
    VALUES('p','l','game',?,?,'Test',?,?,'league','h',1)`,
    player,
    club,
    number,
    Number(inGoal),
  );
}
function block(sql: SqlStorage, reverse = false) {
  sql.exec(
    "INSERT INTO person_blocks(id,owner,target,source,blocked_at) VALUES('b',?,?,'player',1)",
    reverse ? "account-a" : userId,
    reverse ? userId : "account-a",
  );
}
function request(): RunRequest {
  return {
    id: crypto.randomUUID(),
    gameId: "game",
    level: "own",
    recording: { venue: "Arena", surface: "East", view: "pano" },
    feeds: [],
    assignment: {
      expectedSide: "home",
      numbers: [{ number: 0, personId: "t-a", goalie: false }],
      colors: {
        home: { primary: "#112233", secondary: "#abcdee" },
        away: { primary: "#ddeeff", secondary: "#765432" },
      },
    },
  };
}
function order(
  storage: DurableObjectStorage,
  r: RunRequest,
  confirmation?: string,
) {
  return storage.transactionSync(() =>
    reviewOrder(storage, actor, runtime, [], [r], confirmation),
  );
}

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => {
  expect(outbound).not.toHaveBeenCalled();
});
beforeEach(() =>
  run((sql) => {
    seedTeam(sql, "t");
    seedGame(sql, "t", "game", 1, {});
    sql.exec("UPDATE games SET home=1,season_ref='s',ends_at=starts_at+2700");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id) VALUES('account-a','t-a'),('account-b','t-b'),('account-c','t-c'),(?,'t-d')",
      userId,
    );
    register(sql, "ref-t-a", "0");
    register(sql, "ref-t-b", "18");
    register(sql, "ref-t-c", "42");
    publish(sql, ["L1S1", "G1", "SC1", "P1L"]);
  }),
);

it("offers only team numbers and published roles in staff options, without identities for opponents or practice", () =>
  run((sql) => {
    seedTeam(sql, "u");
    seedGame(sql, "u", "foreign", 1, {});
    seedGame(sql, "t", "practice", 2, {});
    seedGame(sql, "t", "playoff", 3, {});
    sql.exec("UPDATE games SET kind=id WHERE id IN ('practice','playoff')");
    publish(sql, ["P1L", "G2", "L1C"], "playoff");
    register(sql, "ref-u-a", "0", "mine-u");
    expect(players(sql)).toStrictEqual([zero, goalie]);
    expect(players(sql, "playoff")).toStrictEqual([zero, goalie, extra]);
    const options = videoOptions(sql, actor, runtime);
    expect(options.games.map((g) => g.id)).toEqual([
      "game",
      "practice",
      "playoff",
    ]);
    expect(options.games[1]).not.toHaveProperty("players");
    expect(JSON.stringify(options)).not.toMatch(
      /account-|ref-t-|mine-t|discord_id/,
    );
    for (const who of [{ staff: false }, { admin: true }, { review: true }])
      expect(() => videoOptions(sql, { ...actor, ...who }, runtime)).toThrow(
        InputError,
      );
    sql.exec("UPDATE team_hone SET plus_enabled=0");
    expect(() => videoOptions(sql, actor, runtime)).toThrow(InputError);
  }));

it("counts unlinked and zero-padded team collisions before visibility and never falls back to the server's #7", () =>
  run((sql) => {
    register(sql, "unlinked", "00");
    register(sql, "ref-t-d", "18");
    sql.exec("DELETE FROM profiles WHERE person_id='t-d'");
    expect(players(sql)).toBeUndefined();
    sql.exec(
      "UPDATE league_roster SET removed_at=2 WHERE player_ref='unlinked'",
    );
    expect(players(sql)).toEqual([zero]);
    sql.exec(
      "UPDATE player_league_links SET conflict='pending' WHERE person_id='t-a'",
    );
    expect(players(sql)).toBeUndefined();
  }));

it("excludes disconnected, departed and blocked profiles, including a block by the player", () =>
  run((sql) => {
    sql.exec("DELETE FROM profiles WHERE person_id='t-b'");
    expect(players(sql)).toEqual([zero]);
    sql.exec(
      "INSERT INTO members(id,name,left_at) VALUES('account-a','Test',2)",
    );
    expect(players(sql)).toBeUndefined();
    sql.exec("UPDATE members SET left_at=NULL");
    for (const reverse of [false, true]) {
      block(sql, reverse);
      expect(players(sql)).toBeUndefined();
      sql.exec("DELETE FROM person_blocks");
    }
  }));

it("no longer offers a player who asked to be forgotten", () =>
  run((sql) => {
    expect(players(sql)).toStrictEqual([zero, goalie]);
    forget(sql, "t-a", now);
    expect(players(sql)).toStrictEqual([goalie]);
  }));

it("never assigns a competitive role from a draft, attendance or preference", () =>
  run((sql) => {
    sql.exec("UPDATE rosters SET state='draft'");
    attendance(sql, "here");
    sql.exec(
      "INSERT INTO player_kinds VALUES('t-a','t','goalie','self','test',1)",
    );
    expect(players(sql)).toBeUndefined();
    sheet(sql, "ref-t-a", "0", false, "other");
    expect(players(sql)).toBeUndefined();
    sheet(sql, "ref-t-b", "18", true);
    expect(players(sql)).toEqual([goalie]);
    sql.exec(
      "UPDATE game_player_stats SET league_team_ref='mine-t' WHERE player_ref='ref-t-a'",
    );
    expect(players(sql)).toEqual([zero, goalie]);
    sheet(sql, "unknown", "00");
    expect(players(sql)).toEqual([goalie]);
  }));

it("requires exact film and consistent sheet, number and role for this date", () =>
  run((sql) => {
    publish(sql, []);
    sql.exec(
      `INSERT INTO game_film(game_id,person_id,report) VALUES('game','t-a','{"number":0,"role":"skater"}')`,
    );
    expect(players(sql)).toEqual([zero]);
    publish(sql, ["G1"]);
    expect(players(sql)).toBeUndefined();
    publish(sql, ["P1R"]);
    sheet(sql, "ref-t-a", "18");
    expect(players(sql)).toBeUndefined();
    sql.exec("UPDATE game_player_stats SET sheet_number='0',goalie=1");
    expect(players(sql)).toBeUndefined();
    sql.exec("UPDATE game_player_stats SET goalie=0");
    expect(players(sql)).toEqual([zero]);
    sql.exec("UPDATE game_film SET person_id='t-c'");
    expect(players(sql)).toBeUndefined();
  }));

it("does not revive disputed links or override an unresolved attendance conflict", () =>
  run((sql) => {
    attendance(sql, "no_show");
    expect(players(sql)).toEqual([goalie]);
    sql.exec("UPDATE attendance SET status='late',disagreement='sheet-absent'");
    expect(players(sql)).toEqual([goalie]);
    sql.exec("UPDATE attendance SET resolved_at=1");
    expect(players(sql)).toEqual([zero, goalie]);
    sql.exec(
      "INSERT INTO team_audit(team_id,person_id,subject,actor_id,at,after) VALUES('t','t-a','film-correction','test',1,'game')",
    );
    expect(players(sql)).toEqual([goalie]);
  }));

it("limits scheduled scrimmages to participating skaters without guessing a color", () =>
  run((sql) => {
    sql.exec("UPDATE games SET kind='scrimmage',status='scheduled',home=NULL");
    expect(players(sql)).toStrictEqual([zero]);
    publish(sql, []);
    expect(players(sql)).toBeUndefined();
    attendance(sql, "here");
    sql.exec(`INSERT INTO availability(game_id,person_id,status,source,set_by,set_at,first_set_at,wait_seq)
    VALUES('game','t-c','in','card','test',1,1,1),('game','t-b','in','card','test',1,1,NULL);
    UPDATE league_roster SET position='G' WHERE player_ref='ref-t-b'`);
    expect(players(sql)).toEqual([zero]);
    sql.exec("UPDATE availability SET wait_seq=NULL");
    expect(players(sql)).toEqual([zero, extra]);
    sheet(sql, "ref-t-a", "0", true);
    expect(players(sql)).toEqual([extra]);
    sql.exec("UPDATE availability SET status='out'");
    expect(players(sql)).toBeUndefined();
  }));

it("omits the proposal on a legacy Workshop without the team view", () =>
  run((sql) => {
    sql.exec("DROP VIEW hone_team_jerseys");
    expect(players(sql)).toBeUndefined();
  }));

it.each([
  "number",
  "unlinked duplicate",
  "role",
  "slot",
  "removal",
  "block",
  "departure",
  "sheet",
  "attendance",
])(
  "rejects a changed %s between preview and confirmation, even after eviction",
  async (reason) => {
    const r = request();
    const token = await run((sql, storage) => {
      expect(players(sql)).toContainEqual(zero);
      const preview = order(storage, r);
      expect(preview.dispatch).toEqual([]);
      expect(JSON.stringify(preview)).not.toMatch(
        /personId|t-a|ref-t-|account-/,
      );
      return preview.result.confirmation;
    });
    await evictDurableObject(workshop());
    await run((sql, storage) => {
      switch (reason) {
        case "number":
          sql.exec(
            "UPDATE league_roster SET roster_number='27' WHERE player_ref='ref-t-a'",
          );
          break;
        case "unlinked duplicate":
          register(sql, "unknown", "00");
          break;
        case "role":
          publish(sql, ["G1"]);
          break;
        case "slot":
          sql.exec(`UPDATE player_league_links SET player_ref='replacement' WHERE person_id='t-a';
          UPDATE league_roster SET player_ref='replacement' WHERE player_ref='ref-t-a'`);
          expect(players(sql)).toContainEqual(zero);
          break;
        case "removal":
          sql.exec("DELETE FROM player_league_links WHERE person_id='t-a'");
          break;
        case "block":
          block(sql, true);
          break;
        case "departure":
          sql.exec(
            "INSERT INTO members(id,name,left_at) VALUES('account-a','Test',1)",
          );
          break;
        case "sheet":
          sheet(sql, "ref-t-a", "0", true);
          break;
        case "attendance":
          attendance(sql, "no_show");
          break;
      }
      expect(() => order(storage, r, token)).toThrow(InputError);
      for (const table of ["hone_jobs", "hone_numbers", "hone_budget_jobs"]) {
        expect(sql.exec(`SELECT 1 FROM ${table}`).toArray()).toEqual([]);
      }
    });
  },
);

it("keeps manual corrections and omissions intact and never releases person or account IDs to the runner", () =>
  run((sql, storage) => {
    const r = request();
    r.assignment.numbers = [{ personId: "t-a", number: 23, goalie: true }];
    const { confirmation } = order(storage, r).result;
    sql.exec(
      "UPDATE league_roster SET roster_number='19' WHERE player_ref='ref-t-b'",
    );
    const commit = order(storage, r, confirmation);
    expect(commit.dispatch[0]?.request.assignment.numbers).toStrictEqual([
      { number: 23, goalie: true },
    ]);
    expect(JSON.stringify(commit)).not.toMatch(/personId|t-a|ref-t-|account-/);
    expect(
      sql.exec("SELECT person_id,number,goalie FROM hone_numbers").toArray(),
    ).toEqual([{ person_id: "t-a", number: 23, goalie: 1 }]);
    expect(order(storage, r, confirmation).dispatch).toEqual([]);
    const ticket = { guildId, teamId: "t", id: r.id };
    const call = (action: "begin" | "check") =>
      storage.transactionSync(() =>
        lifecycle(sql, ticket, runtime, now, true, { action }),
      );
    expect(call("begin").dispatch?.request.assignment.numbers).toEqual([
      { number: 23, goalie: true },
    ]);
    expect(call("check").numbers).toEqual([{ number: 23, goalie: true }]);
    block(sql);
    expect(call("check").numbers).toEqual([]);
  }));

it("keeps scrimmage color explicit, binds participation and permits an empty assignment", () =>
  run((sql, storage) => {
    sql.exec("UPDATE games SET kind='scrimmage',status='scheduled',home=NULL");
    const r = request();
    r.assignment = { expectedSide: "home", numbers: r.assignment.numbers };
    expect(() => order(storage, r)).toThrow(InputError);
    r.assignment.numbers = r.assignment.numbers.map((n) => ({
      ...n,
      color: 9,
    }));
    const { confirmation } = order(storage, r).result;
    publish(sql, []);
    expect(() => order(storage, r, confirmation)).toThrow(InputError);
    publish(sql, ["L1C"]);
    r.assignment.numbers = [];
    const token = order(storage, r).result.confirmation;
    expect(
      order(storage, r, token).dispatch[0]?.request.assignment.numbers,
    ).toEqual([]);
    expect(sql.exec("SELECT 1 FROM hone_numbers").toArray()).toEqual([]);
  }));

it("never accepts a player on an opponent recording", () =>
  run((_, storage) => {
    const r = request();
    delete r.gameId;
    r.level = "medium";
    r.fixture = {
      home: "Other A",
      away: "Other B",
      minutes: 45,
      startsAt: now - 7200,
    };
    expect(() => order(storage, r)).toThrow(InputError);
    r.assignment.numbers = [];
    const { confirmation } = order(storage, r).result;
    expect(
      order(storage, r, confirmation).dispatch[0]?.request.assignment.numbers,
    ).toEqual([]);
  }));

it("withholds a player on two current links when an unlinked teammate also wears the second number", () =>
  run((sql) => {
    sql.exec(`INSERT INTO team_league_links(team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at)
    VALUES ('t','p','l','tie','mine-t','test',0);
    INSERT INTO league_roster(provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,first_seen,last_seen)
    VALUES ('p','l','tie','mine-t','ref-t-a','31',1,1),
           ('p','l','tie','mine-t','unlinked','31',1,1)`);
    expect(players(sql)).toStrictEqual([goalie]);
    sql.exec(
      "UPDATE league_roster SET removed_at=1 WHERE player_ref='unlinked'",
    );
    expect(players(sql)).toStrictEqual([goalie]);
    sql.exec("UPDATE league_roster SET removed_at=1 WHERE season_ref='tie'");
    expect(players(sql)).toStrictEqual([zero, goalie]);
  }));

it("does not choose either identity on a conflicting official sheet or take an incomplete film number", () =>
  run((sql) => {
    sheet(sql, "ref-t-a", "");
    sql.exec("UPDATE game_player_stats SET person_id='t-b'");
    expect(players(sql)).toBeUndefined();
    publish(sql, []);
    sql.exec(`DELETE FROM game_player_stats;
    INSERT INTO game_film VALUES('game','t-a','{"role":"skater"}')`);
    expect(players(sql)).toBeUndefined();
  }));

it("uses an exact local sheet and ignores the local opponent", () =>
  run((sql) => {
    publish(sql, []);
    sql.exec(`UPDATE games SET provider=NULL,league_ref=NULL,game_ref=NULL,season_ref=NULL;
    INSERT INTO game_player_stats(provider,league_ref,game_ref,player_ref,league_team_ref,sheet_name,sheet_number,goalie,source,sheet_hash,fetched_at,person_id)
    VALUES('team','t','game','A','t','Test','00',0,'upload','h',1,'t-a'),
          ('team','t','game','B','opponent','Test','0',0,'upload','h',1,'t-b')`);
    expect(players(sql)).toStrictEqual([zero]);
  }));

it("bounds staff proposals to the 50-person admission limit in numeric order", () =>
  run((sql) => {
    sql.exec(`UPDATE games SET kind='scrimmage';
    DELETE FROM rosters;
    WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<60)
    INSERT INTO people(id,name,number) SELECT 's-'||n,'Extra',CAST(n AS TEXT) FROM seq;
    INSERT INTO profiles(discord_id,person_id) SELECT 'acct-'||id,id FROM people WHERE id LIKE 's-%';
    INSERT INTO player_league_links(person_id,provider,league_ref,player_ref,confirmed_by,confirmed_at)
       SELECT id,'p','l',id,'test',0 FROM people WHERE id LIKE 's-%';
    INSERT INTO league_roster(provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,first_seen,last_seen)
       SELECT 'p','l','s','mine-t',id,number,1,1 FROM people WHERE id LIKE 's-%';
    INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at)
       SELECT 'game',id,'here','roll-call','test',1 FROM people WHERE id LIKE 's-%'`);
    const result = players(sql);
    expect(result).toHaveLength(50);
    expect(result?.map((p) => Number(p.number))).toStrictEqual(
      Array.from({ length: 52 }, (_, i) => i + 1).filter(
        (n) => n !== 18 && n !== 42,
      ),
    );
  }));
