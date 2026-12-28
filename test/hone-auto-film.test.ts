import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env as bindings, env } from "cloudflare:workers";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import { confirm } from "../src/core/links";
import type { Core } from "../src/core/module";
import { creditBalance } from "../src/credits/ledger";
import type { Env } from "../src/env";
import { admit, admitGame } from "../src/team/coaching/admission";
import { autoFilmWake, runAutoFilm } from "../src/team/coaching/auto-film";
import {
  emptyUsage,
  likelyRinkFilmMinutes,
  rinkFilmMinutes,
} from "../src/team/coaching/budget-pricing";
import { saveEvidence } from "../src/team/coaching/evidence";
import { nameFilms } from "../src/team/coaching/film-names";
import { FILM_LISTED } from "../src/team/coaching/film-standing";
import { deliverReserved, lifecycle } from "../src/team/coaching/jobs";
import type { Runtime } from "../src/team/coaching/resources";
import { nextSignIn } from "../src/team/coaching/sign-in-hold";
import type { RunRequest } from "../src/team/coaching/video-api";
import { filmView } from "../src/team/film";
import { setTeamHone } from "../src/team/hone";
import { hideLeaguePlayer, isHiddenPlayer } from "../src/team/league/hidden";
import { applyBatch } from "../src/team/league/sync";
import { teamModule } from "../src/team/module";
import { guildId, userId, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const now = Date.UTC(2030, 0, 20, 12) / 1000;
const HOUR = 3600;
// The longest game that is ordered by itself.
const GAME = likelyRinkFilmMinutes * 60;
const runtime: Runtime = {
  HONE_PROCESSING: "on",
  HONE_LIVEBARN_EMAIL: "test-only@example.invalid",
  HONE_LIVEBARN_PASSWORD: "test-only-password",
  HONE_OPENAI_API_KEY: "test-only",
};
type SqlRow = Record<string, SqlStorageValue>;
const run = <T>(fn: (storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, { storage }) => fn(storage));
const kit = (primary: string, secondary: string) => ({ primary, secondary });
const ours = {
  home: kit("#112233", "#abcdee"),
  away: kit("#ffffff", "#112233"),
};
const theirs = {
  home: kit("#990000", "#000000"),
  away: kit("#ffffff", "#990000"),
};
const jerseys = (colors: typeof ours) =>
  JSON.stringify({ jerseyColors: colors, loginJersey: "next" });

const order = (storage: DurableObjectStorage, at = now, env = runtime) =>
  admitGame(storage, env, { guildId, teamId: "t", gameId: "game" }, at);
const rows = <T extends Record<string, SqlStorageValue>>(
  sql: SqlStorage,
  query: string,
) => sql.exec<T>(query).toArray();
const auto = (sql: SqlStorage) =>
  rows<{ job: string | null; reason: string | null; attempts: number }>(
    sql,
    "SELECT job,reason,attempts FROM hone_film_auto",
  );
const jobs = (sql: SqlStorage) =>
  rows<{ id: string; state: string; owner: string; request: string }>(
    sql,
    "SELECT id,state,owner,request FROM hone_jobs ORDER BY created,rowid",
  );
const spent = (sql: SqlStorage) =>
  creditBalance(sql, { teamId: "t", userId: null }, now).reserved;

// As if the game had never been reviewed or paid for.
function forget(sql: SqlStorage) {
  for (const table of [
    "hone_jobs",
    "hone_budget_jobs",
    "hone_budget_aliases",
    "hone_film_auto",
    "credit_entries",
  ])
    sql.exec(`DELETE FROM ${table}`);
}

function sheet(sql: SqlStorage, who: string, number: string, goalie = 0) {
  sql.exec(
    `INSERT INTO game_player_stats(provider,league_ref,game_ref,player_ref,league_team_ref,sheet_name,sheet_number,goalie,source,sheet_hash,fetched_at)
    VALUES('p','l','game',?,'mine-t','Test',?,?,'league','h',1)`,
    `ref-t-${who}`,
    number,
    goalie,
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
// A home league game against a club on this server, ended 26 hours ago.
beforeEach(() => run(({ sql }) => seed(sql)));
function seed(sql: SqlStorage) {
  seedTeam(sql, "t");
  seedTeam(sql, "u");
  seedGame(sql, "t", "game", 1, {});
  sql.exec("UPDATE teams SET jerseys=? WHERE id='t'", jerseys(ours));
  sql.exec("UPDATE teams SET jerseys=? WHERE id='u'", jerseys(theirs));
  sql.exec(
    `UPDATE games SET home=1,season_ref='s',rink='Sno-King Renton Large Ice',
      opponent='Team u',opponent_team_id='u',starts_at=?,ends_at=?`,
    now - 26 * HOUR - GAME,
    now - 26 * HOUR,
  );
  sql.exec(
    "INSERT INTO team_hone(team_id,plus_enabled,plus_granted,film_from) VALUES('t',1,1,1)",
  );
  sql.exec(
    "INSERT INTO profiles(discord_id,person_id) VALUES('account-a','t-a'),('account-b','t-b'),(?,'t-d')",
    userId,
  );
  for (const [who, number] of [
    ["a", "9"],
    ["b", "31"],
  ])
    sql.exec(
      `INSERT INTO league_roster(provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,first_seen,last_seen)
        VALUES('p','l','s','mine-t',?,?,1,1)`,
      `ref-t-${who}`,
      number,
    );
}

it("orders one review with the registered sheet, both kits and the team's credits", () =>
  run((storage) => {
    const { sql } = storage;
    const result = order(storage);
    expect(result?.dispatch?.request).toMatchObject({
      gameId: "game",
      level: "own",
      recording: {
        venue: "Sno-King Renton",
        surface: "Large Ice",
        view: "pano",
      },
      assignment: {
        expectedSide: "home",
        colors: { home: ours.home, away: theirs.away },
      },
    });
    expect(jobs(sql)).toMatchObject([{ state: "reserved", owner: "auto" }]);
    expect(auto(sql)).toEqual([
      { job: result?.dispatch?.id, reason: null, attempts: 1 },
    ]);
    expect(spent(sql)).toBe(15);
  }));

it("names only players the official sheet gives with the same number", () =>
  run((storage) => {
    const { sql } = storage;
    sheet(sql, "a", "9");
    sheet(sql, "b", "30");
    order(storage);
    expect(
      rows(sql, "SELECT person_id,number,goalie FROM hone_numbers"),
    ).toEqual([{ person_id: "t-a", number: 9, goalie: 0 }]);
  }));

it("names neither of two who wear one number", () =>
  run((storage) => {
    const { sql } = storage;
    sql.exec(
      "UPDATE league_roster SET roster_number='9' WHERE player_ref='ref-t-b'",
    );
    sheet(sql, "a", "9");
    sheet(sql, "b", "9");
    expect(order(storage)?.dispatch).toBeDefined();
    expect(rows(sql, "SELECT person_id FROM hone_numbers")).toEqual([]);
  }));

it("names nobody for a number an unlinked sheet line also wears", () =>
  run((storage) => {
    const { sql } = storage;
    sheet(sql, "a", "9");
    sheet(sql, "stranger", "9");
    sheet(sql, "b", "31");
    order(storage);
    expect(rows(sql, "SELECT person_id FROM hone_numbers")).toEqual([
      { person_id: "t-b" },
    ]);
  }));

it("names a goalie from the sheet as a goalie", () =>
  run((storage) => {
    const { sql } = storage;
    // The seeded lineup seats him as a skater, which would settle nothing.
    sql.exec("DELETE FROM rosters");
    sheet(sql, "b", "31", 1);
    order(storage);
    expect(rows(sql, "SELECT person_id,goalie FROM hone_numbers")).toEqual([
      { person_id: "t-b", goalie: 1 },
    ]);
  }));

it("orders for each of two teams on one server, one review at a time", () =>
  run(async (storage) => {
    const { sql } = storage;
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted,film_from) VALUES('u',1,1,1)",
    );
    seedGame(sql, "u", "away-night", 3, {});
    sql.exec(
      `UPDATE games SET home=1,season_ref='s',rink='Sno-King Renton Large Ice',
      opponent='Team t',opponent_team_id='t',starts_at=?,ends_at=? WHERE id='away-night'`,
      now - 28 * HOUR - GAME,
      now - 28 * HOUR,
    );
    const { core, started } = served(storage, runtime);
    await runAutoFilm(core, now);
    await runAutoFilm(core, now);
    expect(started).toHaveLength(1);
    sql.exec("UPDATE hone_jobs SET state='complete'");
    await runAutoFilm(core, now);
    expect(started).toHaveLength(2);
    expect(rows(sql, "SELECT team_id FROM hone_jobs ORDER BY team_id")).toEqual(
      [{ team_id: "t" }, { team_id: "u" }],
    );
  }));

const links = (sql: SqlStorage) =>
  rows(sql, "SELECT person_id,number FROM hone_numbers ORDER BY number");
const reads = (sql: SqlStorage) =>
  rows(sql, "SELECT jersey,unnamed FROM hone_reads");
// What a finished reading keeps of one look at number 9 before any sheet.
function look(sql: SqlStorage, job: string) {
  sql.exec(
    "INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires) VALUES('c',?,'v','rink',0,10,5,1,?)",
    job,
    now + 86400,
  );
  sql.exec(
    "INSERT INTO hone_reads(clip,side,metric,confidence,at,kind,playoff,role,unnamed) VALUES('c','home','gap',1,5,'game',0,'unknown',9)",
  );
}

it("orders without the sheet, the lineup's numbers as hints that name nobody", () =>
  run((storage) => {
    const { sql } = storage;
    const result = order(storage, now - 26 * HOUR + FILM_LISTED);
    expect(
      result?.dispatch?.request.assignment.numbers.map((n) => n.number),
    ).toContain(9);
    expect(links(sql)).toEqual([]);
  }));

it("names a finished film when the sheet comes, once, and follows a correction", () =>
  run((storage) => {
    const { sql } = storage;
    look(sql, order(storage)?.dispatch?.id as string);
    sql.exec("UPDATE hone_jobs SET state='complete'");
    nameFilms(storage, now);
    expect(links(sql)).toEqual([]);
    sheet(sql, "a", "9");
    expect(autoFilmWake(sql, now)[0]).toBeLessThanOrEqual((now + 1) * 1000);
    nameFilms(storage, now);
    sheet(sql, "b", "31");
    nameFilms(storage, now);
    expect(links(sql)).toEqual([
      { person_id: "t-a", number: 9 },
      { person_id: "t-b", number: 31 },
    ]);
    expect(reads(sql)).toEqual([{ jersey: 9, unnamed: null }]);
    sql.exec("DELETE FROM game_player_stats WHERE player_ref='ref-t-a'");
    sheet(sql, "a", "30");
    nameFilms(storage, now);
    expect(links(sql)).toEqual([{ person_id: "t-b", number: 31 }]);
    expect(reads(sql)).toEqual([{ jersey: null, unnamed: 9 }]);
    expect(rows(sql, "SELECT 1 FROM hone_sheet_news")).toEqual([]);
  }));

it("names nobody who was forgotten before the sheet came", () =>
  run((storage) => {
    const { sql } = storage;
    order(storage);
    sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('t-a',1)");
    sheet(sql, "a", "9");
    nameFilms(storage, now);
    expect(links(sql)).toEqual([]);
  }));

const news = (sql: SqlStorage) => rows(sql, "SELECT 1 FROM hone_sheet_news");

it("takes names back when the sheet line or the league link is removed", () =>
  run((storage) => {
    const { sql } = storage;
    order(storage);
    sheet(sql, "a", "9");
    nameFilms(storage, now);
    sql.exec("DELETE FROM game_player_stats");
    nameFilms(storage, now);
    expect(links(sql)).toEqual([]);
    sheet(sql, "a", "9");
    nameFilms(storage, now);
    expect(links(sql)).toHaveLength(1);
    sql.exec("DELETE FROM player_league_links WHERE person_id='t-a'");
    nameFilms(storage, now);
    expect(links(sql)).toEqual([]);
  }));

it("hints the linked numbers when no lineup was published", () =>
  run((storage) => {
    const { sql } = storage;
    sql.exec("DELETE FROM rosters");
    const result = order(storage, now - 26 * HOUR + FILM_LISTED);
    expect(
      result?.dispatch?.request.assignment.numbers
        .map((n) => n.number)
        .sort((a, b) => a - b),
    ).toEqual([9, 31]);
    expect(links(sql)).toEqual([]);
  }));

it("waits for the next pass when naming failed", () =>
  run((storage) => {
    const { sql } = storage;
    order(storage);
    sheet(sql, "a", "9");
    expect(autoFilmWake(sql, now, now)).toEqual([(now + 600) * 1000]);
  }));

it("names nobody on a film that was withdrawn", () =>
  run((storage) => {
    const { sql } = storage;
    order(storage);
    sql.exec("UPDATE hone_jobs SET state='withdrawn'");
    sheet(sql, "a", "9");
    nameFilms(storage, now);
    expect(links(sql)).toEqual([]);
    expect(news(sql)).toEqual([]);
  }));

it("puts the name on what is read after the sheet came during the reading", () =>
  run((storage) => {
    const { sql } = storage;
    const job = order(storage)?.dispatch?.id as string;
    end(storage, job, { action: "begin" });
    sheet(sql, "a", "9");
    nameFilms(storage, now);
    const read = {
      at: 4,
      observed: true,
      confidence: 0.99,
      sideConfidence: 0.99,
      metric: "touch" as const,
      side: "home" as const,
      number: 9,
      numberConfidence: 0.99,
    };
    saveEvidence(
      sql,
      { job, maxClips: 3, seconds: 3600, skatersOnly: false, side: "home" },
      {
        clips: [
          {
            id: "clip",
            start: 0,
            end: 8,
            at: 4,
            score: 90,
            angle: "rink",
            reads: [read],
          },
        ],
        reviewed: 1,
        usage: emptyUsage(),
        coverage: {
          complete: false,
          mode: "clips",
          seconds: 8,
          sampledFrames: 40,
          intervals: [{ start: 0, end: 8 }],
        },
      },
      now,
    );
    expect(reads(sql)).toEqual([{ jersey: 9, unnamed: null }]);
  }));

it("takes a player on an auto film's sheet linked again", () =>
  run((storage) => {
    const { sql } = storage;
    order(storage);
    sheet(sql, "a", "9");
    nameFilms(storage, now);
    confirm(sql, "player-league", "t-a", "p:l:ref-t-a", "actor");
    expect(news(sql)).toHaveLength(1);
  }));

// The league gives its own id for a player it had only named.
const takeId = (storage: DurableObjectStorage) =>
  applyBatch(
    { storage },
    { kind: "roster", provider: "p", leagueRef: "l", seasonRef: "s" },
    {
      coverage: { season: "s", complete: false },
      warnings: [],
      roster: [
        {
          leagueTeamRef: "mine-t",
          playerRef: "4411",
          name: "Pat A",
          number: "9",
          position: "Skater",
          seasonRef: "s",
        },
      ],
    },
    now,
  );
function byNameOnly(sql: SqlStorage) {
  for (const table of ["league_roster", "player_league_links"])
    sql.exec(
      `UPDATE ${table} SET player_ref='name:pat a' WHERE player_ref='ref-t-a'`,
    );
  sheet(sql, "a", "9");
  sheet(sql, "b", "31");
  sql.exec(
    "UPDATE game_player_stats SET player_ref='name:pat a' WHERE player_ref='ref-t-a'",
  );
  // The same name on the other club is not known to be the same player.
  sql.exec(
    `INSERT INTO game_player_stats(provider,league_ref,game_ref,player_ref,league_team_ref,sheet_name,source,sheet_hash,fetched_at)
    VALUES('p','l','other','name:pat a','theirs','Pat A','league','h',1)`,
  );
  sql.exec(
    `INSERT INTO game_goals(provider,league_ref,game_ref,seq,league_team_ref,period,scorer_ref,assist1_ref,source)
    VALUES('p','l','game',1,'mine-t','1','name:pat a','ref-t-b','league'),
          ('p','l','game',2,'mine-t','1','ref-t-b','name:pat a','league'),
          ('p','l','other',1,'theirs','1','name:pat a',NULL,'league')`,
  );
}
const lineRefs = (sql: SqlStorage) =>
  rows(
    sql,
    "SELECT game_ref,player_ref FROM game_player_stats ORDER BY game_ref,player_ref",
  );

it("keeps a film's name when the player's link takes the league's id", () =>
  run((storage) => {
    const { sql } = storage;
    order(storage);
    byNameOnly(sql);
    nameFilms(storage, now);
    takeId(storage);
    nameFilms(storage, now);
    expect(links(sql)).toEqual([
      { person_id: "t-a", number: 9 },
      { person_id: "t-b", number: 31 },
    ]);
    expect(lineRefs(sql)).toEqual([
      { game_ref: "game", player_ref: "4411" },
      { game_ref: "game", player_ref: "ref-t-b" },
      { game_ref: "other", player_ref: "name:pat a" },
    ]);
    expect(
      rows(
        sql,
        "SELECT scorer_ref,assist1_ref FROM game_goals ORDER BY game_ref,seq",
      ),
    ).toEqual([
      { scorer_ref: "4411", assist1_ref: "ref-t-b" },
      { scorer_ref: "ref-t-b", assist1_ref: "4411" },
      { scorer_ref: "name:pat a", assist1_ref: null },
    ]);
  }));

it("keeps a hidden player hidden under the league's id", () =>
  run((storage) => {
    const { sql } = storage;
    byNameOnly(sql);
    hideLeaguePlayer(sql, {
      provider: "p",
      leagueRef: "l",
      playerRef: "name:pat a",
    });
    takeId(storage);
    for (const player of ["4411", "name:pat a"])
      expect(isHiddenPlayer(sql, { provider: "p", league: "l", player })).toBe(
        true,
      );
  }));

it("does not hide again a league id that has its own row", () =>
  run((storage) => {
    const { sql } = storage;
    byNameOnly(sql);
    takeId(storage);
    // The name has its own row again beside the id's, and only the name is hidden.
    sql.exec(
      `INSERT INTO league_roster SELECT provider, league_ref, season_ref, league_team_ref, 'name:pat a',
         roster_number, position, first_seen, last_seen, removed_at FROM league_roster WHERE player_ref='4411'`,
    );
    hideLeaguePlayer(sql, {
      provider: "p",
      leagueRef: "l",
      playerRef: "name:pat a",
    });
    takeId(storage);
    expect(
      isHiddenPlayer(sql, { provider: "p", league: "l", player: "4411" }),
    ).toBe(false);
  }));

it("moves no sheet line to a league id that another person holds", () =>
  run((storage) => {
    const { sql } = storage;
    order(storage);
    byNameOnly(sql);
    sql.exec(
      "UPDATE player_league_links SET player_ref='4411' WHERE person_id='t-c'",
    );
    takeId(storage);
    expect(lineRefs(sql)).toContainEqual({
      game_ref: "game",
      player_ref: "name:pat a",
    });
  }));

it.each([
  ["left the roster", "DELETE FROM league_roster"],
  ["changed number", "UPDATE league_roster SET roster_number='44'"],
  ["came into a new season", "UPDATE league_roster SET season_ref='next'"],
])(
  "keeps the name of a player who %s when a teammate's link changes",
  (_, change) =>
    run((storage) => {
      const { sql } = storage;
      order(storage);
      sheet(sql, "a", "9");
      sheet(sql, "b", "31");
      nameFilms(storage, now);
      sql.exec(`${change} WHERE player_ref='ref-t-a'`);
      sql.exec(
        "UPDATE player_league_links SET confirmed_at=1 WHERE person_id='t-b'",
      );
      nameFilms(storage, now);
      expect(links(sql)).toEqual([
        { person_id: "t-a", number: 9 },
        { person_id: "t-b", number: 31 },
      ]);
    }),
);

it("leaves names alone while the sheet is in review, and looks again at the decision", () =>
  run((storage) => {
    const { sql } = storage;
    order(storage);
    sheet(sql, "a", "9");
    nameFilms(storage, now);
    sql.exec(
      `INSERT INTO league_review(id,game_id,team_id,kind,subject,detail,created_at,updated_at)
        VALUES('r','game','t','sheet','game','{}',0,0)`,
    );
    sql.exec("DELETE FROM league_roster WHERE player_ref='ref-t-a'");
    // A link change during the review looks at the game again.
    sql.exec(
      "UPDATE player_league_links SET confirmed_at=1 WHERE person_id='t-a'",
    );
    nameFilms(storage, now);
    expect(links(sql)).toEqual([{ person_id: "t-a", number: 9 }]);
    sql.exec("UPDATE league_review SET decision='keep'");
    expect(news(sql)).toHaveLength(1);
    nameFilms(storage, now);
    expect(links(sql)).toEqual([{ person_id: "t-a", number: 9 }]);
  }));

it("names a skater corrected to goalie as a goalie, and his goalie reads", () =>
  run((storage) => {
    const { sql } = storage;
    sql.exec("DELETE FROM rosters");
    look(sql, order(storage)?.dispatch?.id as string);
    sql.exec("UPDATE hone_reads SET role='goalie'");
    sheet(sql, "a", "9");
    nameFilms(storage, now);
    sql.exec("UPDATE game_player_stats SET goalie=1");
    nameFilms(storage, now);
    expect(rows(sql, "SELECT person_id,goalie FROM hone_numbers")).toEqual([
      { person_id: "t-a", goalie: 1 },
    ]);
    expect(reads(sql)).toEqual([{ jersey: 9, unnamed: null }]);
  }));

it("looks again only at the games of the player whose link changed", () =>
  run((storage) => {
    const { sql } = storage;
    order(storage);
    sheet(sql, "b", "31");
    nameFilms(storage, now);
    sql.exec(
      "UPDATE player_league_links SET confirmed_at=1 WHERE person_id='t-c'",
    );
    expect(news(sql)).toEqual([]);
  }));

it.each([
  ["withdrawn", "UPDATE hone_jobs SET state='withdrawn'"],
  ["deleted", "DELETE FROM hone_jobs"],
])("drops the hints of a film that is %s", (_, change) =>
  run((storage) => {
    const { sql } = storage;
    order(storage);
    const hints = () => rows(sql, "SELECT 1 FROM hone_film_hints");
    expect(hints()).not.toEqual([]);
    sql.exec(change);
    expect(hints()).toEqual([]);
  }),
);

it("orders at once when the sheet is in, and a scrimmage without colors", () =>
  run((storage) => {
    const { sql } = storage;
    sheet(sql, "a", "9");
    expect(order(storage, now - 23 * HOUR)?.dispatch).toBeDefined();
    forget(sql);
    sql.exec("UPDATE games SET kind='scrimmage',opponent_team_id=NULL");
    sql.exec("UPDATE teams SET jerseys=NULL");
    const result = order(storage, now - 23 * HOUR);
    expect(result?.dispatch?.request.assignment).toEqual({
      expectedSide: "home",
      numbers: [],
    });
  }));

it.each([
  ["side", "UPDATE games SET home=NULL"],
  ["opponent", "UPDATE games SET opponent='TBD',opponent_team_id=NULL"],
  ["rink", "UPDATE games SET rink='Renton'"],
  ["rink", "UPDATE games SET rink='Paper Lake Arena'"],
  ["colors", "UPDATE teams SET jerseys=NULL WHERE id='t'"],
  ["colors", "UPDATE teams SET jerseys=NULL WHERE id='u'"],
])("writes %s and orders nothing: %s", (reason, change) =>
  run((storage) => {
    const { sql } = storage;
    sql.exec(change);
    expect(order(storage)).toEqual({ reason });
    expect(auto(sql)).toEqual([{ job: null, reason, attempts: 1 }]);
    expect(jobs(sql)).toEqual([]);
    expect(spent(sql)).toBe(0);
  }),
);

it("asks again for a missing kit or a rink after six hours", () =>
  run((storage) => {
    const { sql } = storage;
    sql.exec("UPDATE teams SET jerseys=NULL WHERE id='u'");
    order(storage);
    sql.exec("UPDATE teams SET jerseys=? WHERE id='u'", jerseys(theirs));
    expect(order(storage, now + 5 * HOUR)).toBeUndefined();
    expect(order(storage, now + 6 * HOUR)?.dispatch).toBeDefined();
    expect(auto(sql)).toMatchObject([{ reason: null, attempts: 1 }]);
  }));

it("orders a game once its rink is corrected", () =>
  run((storage) => {
    const { sql } = storage;
    sql.exec("UPDATE games SET rink='Renton'");
    expect(order(storage)).toEqual({ reason: "rink" });
    sql.exec("UPDATE games SET rink='Sno-King Renton Large Ice'");
    expect(order(storage, now + 6 * HOUR)?.dispatch).toBeDefined();
  }));

function handRequest(): RunRequest {
  return {
    id: crypto.randomUUID(),
    gameId: "game",
    level: "own",
    recording: { venue: "Sno-King Renton", surface: "Large Ice", view: "pano" },
    feeds: [],
    assignment: {
      expectedSide: "home",
      numbers: [],
      colors: { home: ours.home, away: theirs.away },
    },
  };
}
const captain = {
  guildId,
  userId,
  teamId: "t",
  now,
  staff: true,
  admin: false,
  review: false,
};
const byHand = (storage: DurableObjectStorage, at = now) =>
  storage.transactionSync(() =>
    admit(
      storage.sql,
      { ...captain, now: at },
      runtime,
      handRequest(),
      [],
      true,
      1e12,
    ),
  );

it("uses a kit a person confirmed only for the same opponent and side", () =>
  run((storage) => {
    const { sql } = storage;
    sql.exec("UPDATE teams SET jerseys=NULL WHERE id='u'");
    byHand(storage);
    sql.exec(
      `UPDATE hone_jobs SET game_id=NULL,fixture='["earlier"]',state='complete'`,
    );
    // The same game is read again below, as if it had never been paid for.
    sql.exec("DELETE FROM hone_budget_jobs");
    sql.exec("UPDATE games SET home=0");
    expect(order(storage)).toEqual({ reason: "colors" });
    sql.exec("DELETE FROM hone_film_auto");
    sql.exec("UPDATE games SET home=1,opponent='Others',opponent_team_id=NULL");
    expect(order(storage)).toEqual({ reason: "colors" });
    sql.exec("DELETE FROM hone_film_auto");
    sql.exec("UPDATE games SET opponent='Team u',opponent_team_id='u'");
    expect(order(storage)?.dispatch?.request.assignment.colors).toEqual({
      home: ours.home,
      away: theirs.away,
    });
  }));

it("orders once when called twice at once", () =>
  runInDurableObject(workshop(), async (_, { storage }) => {
    const results = await Promise.all([0, 1].map(async () => order(storage)));
    expect(results.filter((r) => r?.dispatch)).toHaveLength(1);
    expect(jobs(storage.sql)).toHaveLength(1);
    expect(spent(storage.sql)).toBe(15);
  }));

it("never lets an order by hand and an automatic one both stand", () =>
  run((storage) => {
    const { sql } = storage;
    byHand(storage);
    expect(order(storage)).toBeUndefined();
    expect(jobs(sql)).toHaveLength(1);
    forget(sql);
    const first = order(storage);
    const again = byHand(storage);
    expect(again.dispatch).toBeUndefined();
    expect(again.quote.duplicate).toBe(true);
    expect(jobs(sql).map((j) => j.id)).toEqual([first?.dispatch?.id]);
  }));

it.each(["withdrawn", "uncertain", "complete"])(
  "never orders again after a %s review",
  (state) =>
    run((storage) => {
      const { sql } = storage;
      order(storage);
      sql.exec("UPDATE hone_jobs SET state=?", state);
      expect(order(storage, now + 7 * HOUR)).toBeUndefined();
      expect(jobs(sql)).toHaveLength(1);
    }),
);

const idle = emptyUsage();
const paid = { ...idle, openaiMicros: 100 };
function end(
  storage: DurableObjectStorage,
  id: string,
  update: Parameters<typeof lifecycle>[5],
  at = now,
  env = runtime,
) {
  return storage.transactionSync(() =>
    lifecycle(storage.sql, { guildId, teamId: "t", id }, env, at, true, update),
  );
}
const failed = (
  storage: DurableObjectStorage,
  id: string,
  error: string,
  usage = idle,
  at = now,
) => end(storage, id, { action: "failed", uncertain: false, usage, error }, at);
function started(storage: DurableObjectStorage, at = now, env = runtime) {
  const id = order(storage, at, env)?.dispatch?.id as string;
  expect(id).toBeDefined();
  end(storage, id, { action: "begin" }, at, env);
  return id;
}

it("says once that a game is too long, and asks again only when it is shorter", () =>
  run((storage) => {
    const { sql } = storage;
    const length = (minutes: number) =>
      sql.exec("UPDATE games SET starts_at=ends_at-?", minutes * 60);
    sheet(sql, "a", "9");
    expect(autoFilmWake(sql, now)).toHaveLength(1);
    length(rinkFilmMinutes + 1);
    expect(order(storage)).toEqual({ reason: "long" });
    expect(auto(sql)).toMatchObject([{ job: null, reason: "long" }]);
    expect(jobs(sql)).toEqual([]);
    expect(spent(sql)).toBe(0);
    expect(autoFilmWake(sql, now)).toEqual([]);
    length(rinkFilmMinutes);
    expect(autoFilmWake(sql, now)).toHaveLength(1);
    expect(order(storage, now + 7 * HOUR)?.dispatch).toBeDefined();
  }));

it("does not order again when the film was too long to finish", () =>
  run((storage) => {
    failed(storage, started(storage), "search_timeout");
    expect(order(storage, now + 7 * HOUR)).toBeUndefined();
    expect(autoFilmWake(storage.sql, now)).toEqual([]);
    expect(jobs(storage.sql)).toHaveLength(1);
    expect(spent(storage.sql)).toBe(0);
  }));

it("orders again after a video tool stalled", () =>
  run((storage) => {
    failed(storage, started(storage), "time_limit");
    expect(order(storage, now + 7 * HOUR)?.dispatch).toBeDefined();
    expect(jobs(storage.sql)).toHaveLength(2);
  }));

it("orders again after waiting too long for a slot, three times at most", () =>
  run((storage) => {
    for (let n = 1; n <= 3; n++) failed(storage, started(storage), "expired");
    expect(order(storage)).toBeUndefined();
    expect(jobs(storage.sql)).toHaveLength(3);
    expect(spent(storage.sql)).toBe(0);
  }));

it("orders again when the month ended under a claimed order", () =>
  run((storage) => {
    const { sql } = storage;
    // 8 pm on January 31 in Los Angeles.
    const ends = Date.UTC(2030, 1, 1, 4) / 1000;
    sql.exec("UPDATE games SET starts_at=?,ends_at=?", ends - GAME, ends);
    sheet(sql, "a", "9");
    const before = Date.UTC(2030, 1, 1, 7, 50) / 1000;
    const after = before + 20 * 60;
    const id = started(storage, before, runtime);
    expect(end(storage, id, { action: "check" }, after, runtime)).toMatchObject(
      { allowed: false },
    );
    end(
      storage,
      id,
      { action: "failed", uncertain: false, usage: idle, error: "disabled" },
      after,
      runtime,
    );
    expect(order(storage, after, runtime)?.dispatch).toBeDefined();
  }));

it("orders again after a failure that bought nothing, never after one that did", () =>
  run((storage) => {
    const { sql } = storage;
    failed(storage, started(storage), "stopped");
    const second = started(storage);
    // The team changes something while paid work is under way.
    sql.exec("UPDATE team_hone SET plus_enabled=0");
    failed(storage, second, "stopped", paid);
    sql.exec("UPDATE team_hone SET plus_enabled=1");
    expect(order(storage, now + 7 * HOUR)).toBeUndefined();
    expect(jobs(sql)).toHaveLength(2);
  }));

it("never orders again a review that failed after paid work, though its credits came back", () =>
  run((storage) => {
    const { sql } = storage;
    failed(storage, started(storage), "stopped", paid);
    expect(spent(sql)).toBe(0);
    expect(order(storage, now + 7 * HOUR)).toBeUndefined();
    expect(autoFilmWake(sql, now + 7 * HOUR)).toEqual([]);
    expect(jobs(sql)).toHaveLength(1);
  }));

it.each(["no_recording", "recording_conflict"])(
  "never orders again after %s",
  (error) =>
    run((storage) => {
      failed(storage, started(storage), error);
      expect(order(storage, now + 7 * HOUR)).toBeUndefined();
      expect(jobs(storage.sql)).toHaveLength(1);
    }),
);

it("never orders again a paid review that was withheld", () =>
  run((storage) => {
    const { sql } = storage;
    const id = started(storage);
    sql.exec("UPDATE team_hone SET plus_enabled=0");
    expect(
      end(storage, id, {
        action: "complete",
        cache: false,
        result: {
          coverage: "",
          clips: [],
          reviewed: 0,
          usage: paid,
        } as unknown as Extract<
          Parameters<typeof lifecycle>[5],
          { action: "complete" }
        >["result"],
      }),
    ).toMatchObject({ state: "cancelled" });
    sql.exec("UPDATE team_hone SET plus_enabled=1");
    expect(order(storage)).toBeUndefined();
    expect(jobs(sql)).toHaveLength(1);
    expect(spent(sql)).toBe(0);
  }));

it("ignores a late receipt for a cancelled order once its successor stands", () =>
  run((storage) => {
    const { sql } = storage;
    const first = order(storage)?.dispatch?.id as string;
    end(storage, first, { action: "begin" }, now + 1801);
    const second = order(storage, now + 1860)?.dispatch?.id as string;
    expect(failed(storage, first, "timeout", paid)).toMatchObject({
      state: "cancelled",
    });
    expect(jobs(sql).map((j) => [j.id, j.state])).toEqual([
      [first, "cancelled"],
      [second, "reserved"],
    ]);
    expect(spent(sql)).toBe(15);
  }));

it("orders again after a cancellation before it began, three times at most", () =>
  run((storage) => {
    const { sql } = storage;
    for (let n = 1; n <= 3; n++) {
      const id = order(storage)?.dispatch?.id;
      expect(id).toBeDefined();
      // Begun too late: the reservation is cancelled and the credits come back.
      storage.transactionSync(() =>
        lifecycle(
          sql,
          { guildId, teamId: "t", id: id as string },
          runtime,
          now + 1801,
          true,
          { action: "begin" },
        ),
      );
      expect(jobs(sql).at(-1)?.state).toBe("cancelled");
      expect(auto(sql)).toEqual([{ job: id, reason: null, attempts: n }]);
    }
    expect(order(storage)).toBeUndefined();
    expect(jobs(sql)).toHaveLength(3);
    expect(spent(sql)).toBe(0);
  }));

it("orders nothing without monthly credits, and leaves extra credits alone", () =>
  run((storage) => {
    const { sql } = storage;
    const month = "2030-01";
    sql.exec(
      `INSERT INTO credit_entries(team_id,account,month,amount,included,state,reference,feature,created_at,settled_at,operator_id)
      VALUES('t','',?,286,300,'used','spent','game',?,1,NULL),('t','',?,500,300,'granted','grant',NULL,?,1,'operator')`,
      month,
      now,
      month,
      now,
    );
    expect(order(storage)).toEqual({ reason: "credits" });
    expect(jobs(sql)).toEqual([]);
    expect(
      creditBalance(sql, { teamId: "t", userId: null }, now).available,
    ).toBe(514);
    expect(order(storage, now + 5 * HOUR)).toBeUndefined();
    expect(order(storage, now + 7 * HOUR)).toEqual({ reason: "credits" });
  }));

// All but 15 of January's 300 monthly credits, or all of them.
function used(sql: SqlStorage, amount: number) {
  sql.exec(
    `INSERT INTO credit_entries(team_id,account,month,amount,included,state,reference,feature,created_at,settled_at,operator_id)
    VALUES('t','','2030-01',?,300,'used','spent','game',?,1,NULL)`,
    amount,
    now,
  );
}

it("orders with the new month's credits a game the last month could not", () =>
  run((storage) => {
    const { sql } = storage;
    // 8 pm on January 31 in Los Angeles.
    const ends = Date.UTC(2030, 1, 1, 4) / 1000;
    sql.exec("UPDATE games SET starts_at=?,ends_at=?", ends - GAME, ends);
    sheet(sql, "a", "9");
    used(sql, 300);
    expect(order(storage, ends + 2 * HOUR, runtime)).toEqual({
      reason: "credits",
    });
    expect(order(storage, ends + 8 * HOUR, runtime)?.dispatch).toBeDefined();
  }));

it("orders a game once another order's credits come back", () =>
  run((storage) => {
    const { sql } = storage;
    another(sql, "g2", 2, 27);
    used(sql, 285);
    const first = admitGame(
      storage,
      runtime,
      { guildId, teamId: "t", gameId: "g2" },
      now,
    )?.dispatch?.id as string;
    expect(order(storage)).toEqual({ reason: "credits" });
    end(storage, first, { action: "begin" });
    failed(storage, first, "stopped");
    expect(order(storage, now + 6 * HOUR)?.dispatch).toBeDefined();
  }));

it.each([
  ["switched off", "UPDATE team_hone SET film_auto=0"],
  ["without Hone+", "UPDATE team_hone SET plus_enabled=0"],
  ["ended before the start mark", `UPDATE team_hone SET film_from=${now}`],
  ["a practice", "UPDATE games SET kind='practice'"],
  ["cancelled", "UPDATE games SET status='cancelled'"],
  ["archived", "UPDATE games SET archived_at=1"],
  [
    "ended under twenty minutes ago",
    `UPDATE games SET starts_at=${now - HOUR},ends_at=${now - 600}`,
  ],
  [
    "ended over 48 hours ago",
    `UPDATE games SET starts_at=${now - 50 * HOUR},ends_at=${now - 49 * HOUR}`,
  ],
])("leaves a game %s alone", (_, change) =>
  run((storage) => {
    storage.sql.exec(change);
    expect(order(storage)).toBeUndefined();
    expect(auto(storage.sql)).toEqual([]);
    expect(jobs(storage.sql)).toEqual([]);
  }),
);

it.each([
  ["a paused server", "suspended", Date.now()],
  ["a server the bot left", "absent-since", 1],
  ["Teams off", "modules", { team: { on: false } }],
  ["a broken Teams", "module-broken:team", 1],
])("orders nothing with %s", (_, key, value) =>
  run((storage) => {
    storage.kv.put(key, value);
    expect(order(storage)).toBeUndefined();
    expect(auto(storage.sql)).toEqual([]);
  }),
);

it("orders nothing on a review server or without recording access", () =>
  run((storage) => {
    expect(
      admitGame(
        storage,
        runtime,
        { guildId: "9".repeat(20), teamId: "t", gameId: "game" },
        now,
      ),
    ).toBeUndefined();
    expect(
      order(storage, now, {
        ...runtime,
        HONE_LIVEBARN_EMAIL: "",
        HONE_LIVEBARN_PASSWORD: "",
      }),
    ).toBeUndefined();
    expect(
      order(storage, now, { ...runtime, HONE_PROCESSING: "off" }),
    ).toBeUndefined();
    expect(auto(storage.sql)).toEqual([]);
  }));

// A core whose runners only record what they were asked to start.
function served(storage: DurableObjectStorage, env = runtime, fail = false) {
  const started: string[] = [];
  const core = {
    storage,
    league: { guildId },
    env: {
      ...env,
      HONE_COORDINATOR: (bindings as unknown as Env).HONE_COORDINATOR,
      HONE_RUNNERS: {
        getByName: () => ({
          start: async ({ id }: { id: string }) => {
            if (fail) throw new Error("lost");
            started.push(id);
          },
        }),
      },
    },
  } as unknown as Core;
  return { core, started };
}

function another(sql: SqlStorage, id: string, n: number, endedAgo: number) {
  seedGame(sql, "t", id, n, {});
  sql.exec(
    `UPDATE games SET home=1,season_ref='s',rink='Sno-King Renton Large Ice',
    opponent='Team u',opponent_team_id='u',starts_at=?,ends_at=? WHERE id=?`,
    now - endedAgo * HOUR - GAME,
    now - endedAgo * HOUR,
    id,
  );
}
const begin = (storage: DurableObjectStorage, id: string, at = now) =>
  storage.transactionSync(() =>
    lifecycle(storage.sql, { guildId, teamId: "t", id }, runtime, at, true, {
      action: "begin",
    }),
  );

it("orders one game a pass and waits while that one is reserved", () =>
  runInDurableObject(workshop(), async (_, { storage }) => {
    const { sql } = storage;
    another(sql, "g2", 2, 27);
    another(sql, "g3", 3, 25);
    const { core, started } = served(storage);
    await runAutoFilm(core, now);
    await runAutoFilm(core, now + 60);
    expect(started).toHaveLength(1);
    expect(auto(sql)).toHaveLength(1);
    begin(storage, started[0] as string);
    await runAutoFilm(core, now + 120);
    begin(storage, started[1] as string);
    await runAutoFilm(core, now + 180);
    expect(jobs(sql).map((j) => JSON.parse(j.request).gameId)).toEqual([
      "g2",
      "game",
      "g3",
    ]);
    expect(spent(sql)).toBe(45);
  }));

it("makes one job and one reservation from two passes at once", () =>
  runInDurableObject(workshop(), async (_, { storage }) => {
    another(storage.sql, "g2", 2, 27);
    const { core, started } = served(storage);
    await Promise.all([runAutoFilm(core, now), runAutoFilm(core, now)]);
    expect(started).toHaveLength(1);
    expect(jobs(storage.sql)).toHaveLength(1);
    expect(spent(storage.sql)).toBe(15);
  }));

it("delivers the same reservation again when its start was lost", () =>
  runInDurableObject(workshop(), async (_, { storage }) => {
    const { sql } = storage;
    await expect(
      runAutoFilm(served(storage, runtime, true).core, now),
    ).rejects.toThrow("lost");
    const [job] = jobs(sql);
    sql.exec("UPDATE hone_jobs SET updated=0");
    const restarted = served(storage);
    await runAutoFilm(restarted.core, now + 120);
    await deliverReserved(restarted.core);
    expect(restarted.started).toEqual([job?.id]);
    expect(jobs(sql)).toHaveLength(1);
    expect(spent(sql)).toBe(15);
  }));

it("reserves one game when a start is lost, however many are due", () =>
  runInDurableObject(workshop(), async (_, { storage }) => {
    another(storage.sql, "g2", 2, 27);
    await expect(
      runAutoFilm(served(storage, runtime, true).core, now),
    ).rejects.toThrow("lost");
    expect(jobs(storage.sql)).toHaveLength(1);
    expect(spent(storage.sql)).toBe(15);
  }));

it("orders a game again, paid once, when its order waited over 30 minutes", () =>
  runInDurableObject(workshop(), async (_, { storage }) => {
    const { sql } = storage;
    const { core, started } = served(storage);
    await runAutoFilm(core, now);
    expect(begin(storage, started[0] as string, now + 1801)).toMatchObject({
      state: "cancelled",
    });
    await runAutoFilm(core, now + 1860);
    expect(started).toHaveLength(2);
    expect(auto(sql)).toEqual([{ job: started[1], reason: null, attempts: 2 }]);
    expect(spent(sql)).toBe(15);
  }));

it("passes over a game it cannot order and takes the next", () =>
  runInDurableObject(workshop(), async (_, { storage }) => {
    another(storage.sql, "g2", 2, 27);
    storage.sql.exec("UPDATE games SET rink='Renton' WHERE id='g2'");
    const { core, started } = served(storage);
    await runAutoFilm(core, now);
    expect(started).toHaveLength(1);
    expect(auto(storage.sql)).toHaveLength(2);
  }));

it("never orders a season when the switch goes on", () =>
  runInDurableObject(workshop(), async (_, { storage }) => {
    const { sql } = storage;
    for (let n = 2; n < 8; n++) another(sql, `g${n}`, n, 24 * n);
    const { core, started } = served(storage);
    setTeamHone(sql, "t", "film-auto", false, "admin", now - HOUR);
    setTeamHone(sql, "t", "film-auto", true, "admin", now);
    await runAutoFilm(core, now);
    expect(started).toEqual([]);
    expect(autoFilmWake(sql, now)).toEqual([]);
  }));

it("counts a row nobody marked from its first pass", () =>
  runInDurableObject(workshop(), async (_, { storage }) => {
    const { sql } = storage;
    sql.exec("UPDATE team_hone SET film_from=0");
    const { core, started } = served(storage);
    await runAutoFilm(core, now);
    expect(started).toEqual([]);
    expect(rows(sql, "SELECT film_from FROM team_hone")).toEqual([
      { film_from: now },
    ]);
  }));

it("remembers its pass even where it cannot order", () =>
  runInDurableObject(workshop(), async (_, { storage }) => {
    const { core } = served(storage);
    await runAutoFilm({ ...core, env: undefined } as unknown as Core, now);
    expect(storage.kv.get("film-ran")).toBe(now);
  }));

it.each([
  ["no grant", "UPDATE team_hone SET plus_granted=0"],
  ["Hone off for the team", "UPDATE team_hone SET enabled=0"],
  [
    "Hone off for the server",
    "INSERT INTO server_hone(id,enabled) VALUES(1,0)",
  ],
])("never wakes for a game with %s", (_, change) =>
  run(({ sql }) => {
    sql.exec(change);
    expect(autoFilmWake(sql, now)).toEqual([]);
  }),
);

it("writes the standing review's row when it answers for this game", () =>
  run((storage) => {
    const { sql } = storage;
    const id = order(storage)?.dispatch?.id;
    // Its job no longer names this entry; the recording's receipt still does.
    sql.exec("UPDATE hone_jobs SET game_id=NULL,state='complete'");
    sql.exec("DELETE FROM hone_film_auto");
    expect(order(storage)).toBeUndefined();
    expect(auto(sql)).toEqual([{ job: id, reason: null, attempts: 1 }]);
    expect(jobs(sql)).toHaveLength(1);
    expect(autoFilmWake(sql, now)).toEqual([]);
  }));

it("leaves out only the player an earlier camera review disputes", () =>
  run((storage) => {
    const { sql } = storage;
    sheet(sql, "a", "9");
    sheet(sql, "b", "31");
    order(storage);
    // As a goalie camera review that put the first player in goal.
    sql.exec(`UPDATE hone_jobs SET state='complete',fixture='["camera"]',
      request=json_set(request,'$.goalieCamera',json('{}'))`);
    sql.exec("UPDATE hone_numbers SET goalie=1 WHERE person_id='t-a'");
    sql.exec("DELETE FROM hone_numbers WHERE person_id='t-b'");
    sql.exec("DELETE FROM hone_budget_jobs");
    sql.exec("DELETE FROM hone_film_auto");
    const id = order(storage)?.dispatch?.id;
    expect(
      rows(sql, `SELECT person_id FROM hone_numbers WHERE job='${id}'`),
    ).toEqual([{ person_id: "t-b" }]);
  }));

it("releases an order no runner began in 30 minutes, and only an automatic one", () =>
  runInDurableObject(workshop(), async (_, { storage }) => {
    const { sql } = storage;
    const { core, started } = served(storage);
    await runAutoFilm(core, now);
    await runAutoFilm(core, now + 1800);
    expect(jobs(sql).map((j) => j.state)).toEqual(["reserved"]);
    await runAutoFilm(core, now + 1801);
    expect(jobs(sql).map((j) => j.state)).toEqual(["cancelled", "reserved"]);
    expect(spent(sql)).toBe(15);
    begin(storage, started[1] as string, now + 1801);
    await runAutoFilm(core, now + 2 * HOUR);
    expect(jobs(sql).map((j) => j.state)).toEqual(["cancelled", "running"]);
    forget(sql);
    byHand(storage);
    await runAutoFilm(core, now + 2 * HOUR);
    expect(jobs(sql).map((j) => j.state)).toEqual(["reserved"]);
  }));

it("delivers the other reservations when one start throws", () =>
  runInDurableObject(workshop(), async (_, { storage }) => {
    const { sql } = storage;
    another(sql, "g2", 2, 27);
    order(storage);
    admitGame(storage, runtime, { guildId, teamId: "t", gameId: "g2" }, now);
    sql.exec("UPDATE hone_jobs SET updated=0");
    let calls = 0;
    const { core } = served(storage);
    (core.env as unknown as { HONE_RUNNERS: object }).HONE_RUNNERS = {
      getByName: () => ({
        start: async () => {
          if (!calls++) throw new Error("lost");
        },
      }),
    };
    await expect(deliverReserved(core)).rejects.toThrow("lost");
    expect(calls).toBe(2);
  }));

it.each([
  ["a server without Teams", "modules", { team: { on: false } }],
  ["a halted server", "suspended", Date.now()],
])("orders nothing on %s", (_, key, value) =>
  runInDurableObject(workshop(), async (_, { storage }) => {
    storage.kv.put(key, value);
    const { core, started } = served(storage);
    await runAutoFilm(core, now);
    expect(started).toEqual([]);
    expect(jobs(storage.sql)).toEqual([]);
  }),
);

it("orders nothing on a review server", () =>
  runInDurableObject(workshop(), async (_, { storage }) => {
    const { core, started } = served(storage);
    await runAutoFilm(
      { ...core, league: { guildId: "9".repeat(20) } } as Core,
      now,
    );
    expect(started).toEqual([]);
  }));

it("wakes when a game is next due, and not while nothing can change", () =>
  run(({ sql }) => {
    const ends = now - 26 * HOUR;
    const wake = () => autoFilmWake(sql, ends, ends);
    expect(wake()).toEqual([(ends + FILM_LISTED) * 1000]);
    // Overdue: waits out the time since the last pass, not a spin.
    expect(autoFilmWake(sql, now, now - 60)).toEqual([(now - 60 + 600) * 1000]);
    sql.exec(
      "INSERT INTO hone_film_auto(team_id,game_id,reason,at) VALUES('t','game','colors',?)",
      now,
    );
    expect(autoFilmWake(sql, now)).toEqual([(now + 6 * HOUR) * 1000]);
    for (const reason of ["credits", "rink"]) {
      sql.exec("UPDATE hone_film_auto SET reason=?", reason);
      expect(autoFilmWake(sql, now)).toEqual([(now + 6 * HOUR) * 1000]);
    }
    sql.exec("DELETE FROM hone_film_auto");
    sql.exec("UPDATE team_hone SET film_auto=0");
    expect(autoFilmWake(sql, now)).toEqual([]);
  }));

// The alarm reads the real clock: a game that ended 26 hours ago by it.
function live(instance: object, sql: SqlStorage) {
  const at = Math.floor(Date.now() / 1000);
  sql.exec(
    "UPDATE games SET starts_at=?,ends_at=?",
    at - 26 * HOUR - GAME,
    at - 26 * HOUR,
  );
  const started: string[] = [];
  const own = instance as { env: object };
  own.env = {
    ...own.env,
    ...runtime,
    HONE_RUNNERS: {
      getByName: () => ({
        start: async ({ id }: { id: string }) => void started.push(id),
      }),
    },
  };
  return started;
}

it("is ordered by the server's alarm, which comes back for a later game", () =>
  runInDurableObject(workshop(), async (instance, { storage }) => {
    const started = live(instance, storage.sql);
    await instance.alarm();
    expect(started).toHaveLength(1);
    storage.sql.exec("DELETE FROM hone_jobs");
    storage.sql.exec("DELETE FROM hone_film_auto");
    const ends = Math.floor(Date.now() / 1000);
    storage.sql.exec("UPDATE games SET ends_at=?", ends);
    // Run what the team's other work has due, which would wake at once.
    await instance.alarm();
    await storage.deleteAlarm();
    await (instance as unknown as { schedule(): Promise<void> }).schedule();
    expect(await storage.getAlarm()).toBe(
      (Math.ceil(ends / 1800) * 1800 + FILM_LISTED) * 1000,
    );
  }));

it("backs off alone when it fails, leaving the team's other work on time", () =>
  runInDurableObject(workshop(), async (instance, { storage }) => {
    live(instance, storage.sql);
    storage.sql.exec("ALTER TABLE hone_film_auto RENAME TO gone");
    expectLogs("module_tick_failed", "module_wake_failed");
    await instance.alarm();
    const keys = [...storage.kv.list({ prefix: "module-backoff:" })].map(
      ([key]) => key,
    );
    expect(keys).toEqual(["module-backoff:film:order"]);
    const backoff = storage.kv.get<{ until: number }>(
      "module-backoff:film:order",
    );
    expect(backoff?.until).toBeGreaterThan(Date.now());
    expect(await storage.getAlarm()).toBeGreaterThanOrEqual(
      backoff?.until ?? 0,
    );
  }));

it("orders nothing from the alarm of a review server", () =>
  runInDurableObject(workshop(), async (instance, { storage }) => {
    const started = live(instance, storage.sql);
    Object.defineProperty(instance, "review", { get: () => true });
    await instance.alarm();
    expect(started).toEqual([]);
    expect(auto(storage.sql)).toEqual([]);
    expect(storage.kv.get("film-ran")).toBeUndefined();
  }));

it("keeps a runner's alarm when the reply to its claim is lost", () =>
  runInDurableObject(
    (env as unknown as Env).HONE_RUNNERS.getByName("lost-claim"),
    async (instance, { storage }) => {
      storage.kv.put("run", {
        ticket: { guildId, teamId: "t", id: "job" },
        token: "token",
        staged: 0,
        received: 0,
        stored: [],
      });
      const own = instance as unknown as { env: object };
      own.env = {
        ...own.env,
        WORKSHOPS: {
          getByName: () => ({
            honeLifecycle: async () => {
              throw new Error("lost");
            },
          }),
        },
      };
      const before = Date.now();
      await expect(instance.alarm()).rejects.toThrow("lost");
      expect(await storage.getAlarm()).toBeGreaterThan(before);
    },
  ));

it("says what an automatic order lacked until there is a review or the switch is off", () =>
  run((storage) => {
    const { sql } = storage;
    const missing = () => {
      type Game = Parameters<typeof filmView>[1] & SqlRow;
      const game = rows<Game>(sql, "SELECT * FROM games WHERE id='game'")[0];
      return filmView(sql, game as Game, now, []).missing;
    };
    expect(missing()).toBeUndefined();
    sql.exec("UPDATE teams SET jerseys=NULL WHERE id='t'");
    expect(order(storage)).toEqual({ reason: "colors" });
    expect(missing()).toBe("colors");
    sql.exec("UPDATE team_hone SET film_auto=0");
    expect(missing()).toBeUndefined();
    sql.exec("UPDATE team_hone SET film_auto=1");
    sql.exec("UPDATE teams SET jerseys=? WHERE id='t'", jerseys(ours));
    expect(order(storage, now + 7 * HOUR)).toHaveProperty("dispatch");
    expect(missing()).toBeUndefined();
  }));

// The game as a second row: the same ice and people, no league reference.
function copyGame(sql: SqlStorage, id: string, set = "") {
  const columns = rows<{ name: string }>(
    sql,
    "SELECT name FROM pragma_table_info('games') WHERE name<>'id'",
  ).map((c) => c.name);
  const values = columns.map((c) =>
    c === "provider" || (c.endsWith("_ref") && c !== "opponent_ref")
      ? "NULL"
      : c,
  );
  sql.exec(
    `INSERT INTO games(id,${columns.join()}) SELECT ?,${values.join()} FROM games WHERE id='game'`,
    id,
  );
  if (set) sql.exec(`UPDATE games SET ${set} WHERE id=?`, id);
}
const orderFor = (
  storage: DurableObjectStorage,
  gameId: string,
  at = now,
  teamId = "t",
  env = runtime,
) => admitGame(storage, env, { guildId, teamId, gameId }, at);
const view = (sql: SqlStorage, id: string) => {
  const [game] = rows<Parameters<typeof filmView>[1] & SqlRow>(
    sql,
    `SELECT * FROM games WHERE id='${id}'`,
  );
  return filmView(sql, game as NonNullable<typeof game>, now, []);
};

it("buys a game that stands twice on the schedule once", () =>
  run((storage) => {
    const { sql } = storage;
    copyGame(sql, "again");
    copyGame(sql, "third");
    for (const id of ["game", "again", "third"]) orderFor(storage, id);
    expect(jobs(sql)).toHaveLength(1);
    expect(spent(sql)).toBe(15);
    expect(orderFor(storage, "again", now + 7 * HOUR)).toEqual({
      reason: "reviewed",
    });
  }));

it("passes over a copy added after the order and shows the review", () =>
  run((storage) => {
    const { sql } = storage;
    order(storage);
    copyGame(sql, "again");
    expect(orderFor(storage, "again")).toEqual({ reason: "reviewed" });
    expect(view(sql, "again")).toMatchObject({
      missing: "reviewed",
      reviewed: "game",
    });
    // An upload names no recording: the game's own rink says which ice it was.
    sql.exec(
      "UPDATE hone_jobs SET owner=?,request=json_remove(request,'$.recording')",
      userId,
    );
    expect(orderFor(storage, "again", now + 7 * HOUR)).toEqual({
      reason: "reviewed",
    });
    // A review on a game that is gone is bought, but cannot be opened.
    sql.exec("UPDATE games SET archived_at=1 WHERE id='game'");
    expect(view(sql, "again").missing).toBe("reviewed");
    expect(view(sql, "again")).not.toHaveProperty("reviewed");
  }));

it("orders the copy once the first order failed unpaid", () =>
  run((storage) => {
    const { sql } = storage;
    const first = order(storage)?.dispatch;
    copyGame(sql, "again");
    expect(orderFor(storage, "again")).toEqual({ reason: "reviewed" });
    lifecycle(
      sql,
      { guildId, teamId: "t", id: first?.id as string },
      runtime,
      // Begun too late: the reservation is cancelled and the credits come back.
      now + 1801,
      true,
      { action: "begin" },
      storage,
    );
    expect(jobs(sql)).toMatchObject([{ state: "cancelled" }]);
    expect(view(sql, "again").missing).toBeUndefined();
    expect(orderFor(storage, "again", now + 7 * HOUR)).toHaveProperty(
      "dispatch",
    );
    expect(orderFor(storage, "game", now + 7 * HOUR)).toEqual({
      reason: "reviewed",
    });
    expect(spent(sql)).toBe(15);
  }));

it("orders both of two games that only touch, and of two sheets", () =>
  run((storage) => {
    const { sql } = storage;
    copyGame(sql, "next", "starts_at=ends_at,ends_at=ends_at+1200");
    copyGame(sql, "beside", "rink='Sno-King Renton Small Ice'");
    for (const id of ["game", "next", "beside"])
      expect(orderFor(storage, id)).toHaveProperty("dispatch");
    expect(spent(sql)).toBe(45);
  }));

it("lets another team on the same sheet order its own", () =>
  run((storage) => {
    const { sql } = storage;
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted,film_from) VALUES('u',1,1,1)",
    );
    copyGame(
      sql,
      "theirs",
      "team_id='u',home=0,opponent='Team t',opponent_ref=NULL,opponent_team_id='t'",
    );
    expect(orderFor(storage, "game", now, "t")).toHaveProperty("dispatch");
    expect(orderFor(storage, "theirs", now, "u")).toHaveProperty("dispatch");
  }));

it("never buys a game again when it is moved after its order", () =>
  run((storage) => {
    const { sql } = storage;
    expect(order(storage)?.dispatch).toBeDefined();
    for (const [column, value] of [
      ["starts_at", now - 20 * HOUR],
      ["ends_at", now - 19 * HOUR],
      ["rink", "Sno-King Kirkland"],
      ["kind", "scrimmage"],
      ["opponent", "Somebody else"],
    ] as const) {
      sql.exec(`UPDATE games SET ${column}=?`, value);
      for (const later of [0, 7 * HOUR, 13 * HOUR]) order(storage, now + later);
    }
    expect(jobs(sql)).toHaveLength(1);
    expect(spent(sql)).toBe(15);
  }));

it("orders as nobody: no account is the automatic owner, and no share is used", () =>
  run((storage) => {
    const { sql } = storage;
    expect(order(storage)?.dispatch).toBeDefined();
    expect(rows(sql, "SELECT 1 FROM profiles WHERE discord_id='auto'")).toEqual(
      [],
    );
    expect(
      rows(sql, "SELECT account FROM credit_entries WHERE state='reserved'"),
    ).toEqual([{ account: "" }]);
  }));

it("wakes and orders nothing on a server that stands at an older step", () =>
  runInDurableObject(workshop(), async (_, { storage }) => {
    const { sql } = storage;
    sql.exec("DROP TABLE hone_film_auto");
    sql.exec("ALTER TABLE team_hone DROP COLUMN film_auto");
    sql.exec("ALTER TABLE team_hone DROP COLUMN film_from");
    expect(autoFilmWake(sql, now)).toEqual([]);
    const { core, started } = served(storage);
    await runAutoFilm(core, now);
    expect(started).toEqual([]);
    expect(jobs(sql)).toEqual([]);
  }));

const MINUTE = 60;
// The last game ended at `ago` before now, with its sheet in.
function ended(sql: SqlStorage, ago: number) {
  sql.exec(
    "UPDATE games SET starts_at=?,ends_at=? WHERE id='game'",
    now - ago - GAME,
    now - ago,
  );
  sheet(sql, "a", "9");
}

it("orders five minutes after the last half hour is over", () =>
  run((storage) => {
    const { sql } = storage;
    // It ends on a half hour.
    ended(sql, 0);
    expect(order(storage, now + 4 * MINUTE)).toBeUndefined();
    expect(autoFilmWake(sql, now)).toEqual([(now + 5 * MINUTE) * 1000]);
    // Run late by five minutes: the recording is whole at the next half hour.
    sql.exec("UPDATE games SET ends_at=?", now + 5 * MINUTE);
    expect(autoFilmWake(sql, now)).toEqual([(now + 35 * MINUTE) * 1000]);
    expect(order(storage, now + 34 * MINUTE)).toBeUndefined();
    expect(order(storage, now + 35 * MINUTE)?.dispatch).toBeDefined();
  }));

it("asks for a recording that is not there yet after 10, 20 and 40 minutes, then every 6 hours", () =>
  run((storage) => {
    const { sql } = storage;
    ended(sql, HOUR);
    let at = now;
    for (const wait of [10, 20, 40, 6 * 60, 6 * 60]) {
      const id = started(storage, at);
      expect(failed(storage, id, "not_ready", idle, at)).toEqual({
        state: "cancelled",
      });
      expect(spent(sql)).toBe(0);
      expect(auto(sql)).toEqual([{ job: null, reason: null, attempts: 1 }]);
      expect(autoFilmWake(sql, at)).toEqual([(at + wait * MINUTE) * 1000]);
      expect(order(storage, at + wait * MINUTE - 1)).toBeUndefined();
      at += wait * MINUTE;
    }
    expect(order(storage, at)?.dispatch).toBeDefined();
    expect(
      rows(
        sql,
        "SELECT 1 FROM hone_budget_jobs WHERE actual->>'$.recordingMicros'>0",
      ),
    ).toEqual([]);
  }));

it("stops asking for a recording after it is no longer kept", () =>
  run((storage) => {
    ended(storage.sql, 47 * HOUR);
    failed(storage, started(storage), "not_ready");
    expect(autoFilmWake(storage.sql, now)).toHaveLength(1);
    expect(order(storage, now + HOUR + 1)).toBeUndefined();
  }));

it("says that a recording was never found after the last ask", () =>
  run((storage) => {
    const { sql } = storage;
    ended(sql, 48 * HOUR - 10 * MINUTE);
    expect(failed(storage, started(storage), "not_ready")).toEqual({
      state: "failed",
    });
    expect(rows(sql, "SELECT error FROM hone_jobs")).toEqual([
      { error: "No recording found." },
    ]);
    expect(spent(sql)).toBe(0);
    expect(autoFilmWake(sql, now)).toEqual([]);
  }));

it("orders a game whose wait for film a refused sign-in outlasted", async () => {
  const coordinator = () =>
    (bindings as unknown as Env).HONE_COORDINATOR.getByName("installation");
  const morning = nextSignIn(now * 1000) / 1000;
  await run(({ sql }) => ended(sql, 47 * HOUR));
  expectLogs("livebarn_sign_in_refused");
  vi.setSystemTime(now * 1000);
  try {
    await coordinator().refuseSignIn();
    await run(async (storage) => {
      const { core, started } = served(storage);
      await runAutoFilm(core, now);
      expect(started).toEqual([]);
      vi.setSystemTime(morning * 1000);
      // Past the 48 hours the recording is asked for.
      expect(morning - (now - 47 * HOUR)).toBeGreaterThan(48 * HOUR);
      await runAutoFilm(core, morning);
      expect(started).toHaveLength(1);
    });
  } finally {
    vi.useRealTimers();
    await runInDurableObject(coordinator(), (_, { storage }) =>
      storage.kv.delete("sign-in-held"),
    );
  }
});

it("does not ask quickly again after a refused sign-in", () =>
  run((storage) => {
    const { sql } = storage;
    ended(sql, HOUR);
    const id = started(storage);
    failed(storage, id, "unauthorized");
    // Kept as a failure with its attempt used, outside the quick schedule.
    expect(auto(sql)).toEqual([{ job: id, reason: null, attempts: 1 }]);
    expect(rows(sql, "SELECT state,error FROM hone_jobs")).toEqual([
      { state: "failed", error: "Recording access failed." },
    ]);
  }));

it("leaves an order by hand as it was when the recording is not there", () =>
  run((storage) => {
    const { sql } = storage;
    const id = byHand(storage).dispatch?.id as string;
    end(storage, id, { action: "begin" });
    expect(failed(storage, id, "not_ready")).toEqual({ state: "failed" });
    expect(rows(sql, "SELECT error FROM hone_jobs")).toEqual([
      { error: "Couldn’t complete the review." },
    ]);
  }));

it("orders and pays once when two alarms run at once", () =>
  run(async (storage) => {
    ended(storage.sql, HOUR);
    const { core, started } = served(storage);
    await Promise.all([runAutoFilm(core, now), runAutoFilm(core, now)]);
    expect(started).toHaveLength(1);
    expect(jobs(storage.sql)).toHaveLength(1);
    expect(spent(storage.sql)).toBe(15);
  }));

it("orders and pays once across a restart that lost the hand-off", () =>
  run(async (storage) => {
    ended(storage.sql, HOUR);
    await expect(
      runAutoFilm(served(storage, runtime, true).core, now),
    ).rejects.toThrow("lost");
    const after = served(storage);
    await runAutoFilm(after.core, now + 11 * MINUTE);
    expect(after.started).toEqual([]);
    expect(jobs(storage.sql)).toHaveLength(1);
    expect(spent(storage.sql)).toBe(15);
  }));

it("takes a second delivery of not there yet as the first", () =>
  run((storage) => {
    ended(storage.sql, HOUR);
    const id = started(storage);
    failed(storage, id, "not_ready");
    failed(storage, id, "not_ready", idle, now + 5 * MINUTE);
    expect(autoFilmWake(storage.sql, now)).toEqual([
      (now + 10 * MINUTE) * 1000,
    ]);
    expect(order(storage, now + 10 * MINUTE)?.dispatch).toBeDefined();
    expect(jobs(storage.sql)).toHaveLength(2);
    expect(spent(storage.sql)).toBe(15);
  }));

it("orders a waiting game as soon as the pause is cleared by its sheet", () =>
  run((storage) => {
    const { sql } = storage;
    ended(sql, HOUR);
    expect(autoFilmWake(sql, now, now - MINUTE)).toEqual([
      (now + 9 * MINUTE) * 1000,
    ]);
    expect(autoFilmWake(sql, now, undefined)).toEqual([now * 1000]);
  }));

it("ends an order a refused sign-in stopped as if never made, and refuses one by hand in words", () =>
  run((storage) => {
    const { sql } = storage;
    ended(sql, HOUR);
    for (const error of [
      "sign_in_refused",
      "sign_in_unanswered",
      "login_held",
    ]) {
      forget(sql);
      const id = started(storage);
      expect(failed(storage, id, error)).toEqual({ state: "cancelled" });
      expect(spent(sql)).toBe(0);
      expect(auto(sql)).toEqual([{ job: null, reason: null, attempts: 1 }]);
    }
    forget(sql);
    const id = byHand(storage).dispatch?.id as string;
    end(storage, id, { action: "begin" });
    expect(failed(storage, id, "login_held")).toEqual({ state: "failed" });
    expect(rows(sql, "SELECT error FROM hone_jobs")).toEqual([
      { error: "LiveBarn is unavailable." },
    ]);
    expect(spent(sql)).toBe(0);
  }));

it("orders nothing for any server after a refusal, then each game once the next morning", async () => {
  // 11 PM in Los Angeles: the games ended 26 hours before.
  const night = now + 19 * HOUR;
  const morning = nextSignIn(night * 1000) / 1000;
  expect(morning).toBe(night + 7 * HOUR);
  const elsewhere = () =>
    (bindings as unknown as Env).WORKSHOPS.getByName("900000000000000002");
  const other = <T>(fn: (storage: DurableObjectStorage) => T) =>
    runInDurableObject(elsewhere(), (_, { storage }) => fn(storage));
  const coordinator = () =>
    (bindings as unknown as Env).HONE_COORDINATOR.getByName("installation");
  await run(({ sql }) => {
    ended(sql, 7 * HOUR);
    another(sql, "second", 2, 10);
  });
  await other(({ sql }) => {
    seed(sql);
    ended(sql, 7 * HOUR);
  });
  const signIns: string[] = [];
  const pass = (on: typeof run, at: number) =>
    on(async (storage) => {
      const { core, started } = served(storage);
      await runAutoFilm(core, at);
      for (const id of started) end(storage, id, { action: "begin" });
      signIns.push(...started);
      return started;
    });
  expectLogs("livebarn_sign_in_refused");
  vi.setSystemTime(night * 1000);
  try {
    const [first] = await pass(run, night);
    await coordinator().refuseSignIn();
    await run((storage) => {
      failed(storage, first as string, "sign_in_refused", idle, night);
    });
    // A second report the same day is not logged again.
    await coordinator().refuseSignIn();
    for (const minutes of [10, 20, 300]) {
      vi.setSystemTime((night + minutes * MINUTE) * 1000);
      await pass(run, night + minutes * MINUTE);
      await pass(other as typeof run, night + minutes * MINUTE);
    }
    await evictDurableObject(coordinator());
    vi.setSystemTime((morning - 1) * 1000);
    await pass(run, morning - 1);
    await pass(other as typeof run, morning - 1);
    expect(signIns).toEqual([first]);
    expect(await run(({ sql }) => spent(sql))).toBe(0);
    vi.setSystemTime(morning * 1000);
    for (let n = 0; n < 4; n++) {
      await pass(run, morning + n);
      await pass(other as typeof run, morning + n);
    }
    expect(signIns).toHaveLength(4);
  } finally {
    vi.useRealTimers();
  }
});
