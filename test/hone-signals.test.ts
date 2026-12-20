import { runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { clipLocation, evidence } from "../src/team/coaching/evidence";
import {
  linked,
  opponentKey,
  resolvedOpponent,
} from "../src/team/coaching/identity";
import { coachingAccess } from "../src/team/coaching/service";
import {
  matchupAdvisory,
  matchupSignals,
  signalRevision,
} from "../src/team/coaching/signals";
import { gamedayGame } from "../src/team/gameday";
import { teamModule } from "../src/team/module";
import { SMARTMATCH_GENERATOR } from "../src/team/smartmatch/engine";
import { modelVersion } from "../src/team/smartmatch/store";
import { workshop } from "./helpers";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => {
  expect(outbound).not.toHaveBeenCalled();
});

const start = Date.UTC(2030, 0, 15, 20) / 1000;
const nameKey = JSON.stringify(["name", "wolves"]);
const leagueKey = JSON.stringify(["p", "l", "s", "visitor"]);
const sample = {
  mode: "full",
  complete: false,
  seconds: 3600,
  sampledFrames: 18000,
  intervals: [{ start: 0, end: 3600 }],
};
const neutral = {
  pressure: null,
  attempts: 0,
  games: 0,
  support: [],
  retrieval: [],
  finish: [],
};
const note = {
  pressure: "two",
  matched: 12,
  attempts: 12,
  games: 3,
  unclear: 0,
  reviewedOnly: true,
};
const advisory = (sql: SqlStorage) => matchupAdvisory(sql, "t", "next");
const weights = (sql: SqlStorage) => matchupSignals(sql, "t", "next");
const revision = (sql: SqlStorage) => signalRevision(sql, "t", "next");
const current = (sql: SqlStorage, id = "g1") =>
  linked(sql, { id, team_id: "t" });

function run(check: (sql: SqlStorage) => void) {
  return runInDurableObject(workshop(), (_, state) => {
    const { sql } = state.storage;
    seedTeam(sql, "t");
    seedTeam(sql, "u");
    seedGame(sql, "t", "next", 0, {});
    sql.exec("UPDATE games SET status='scheduled',home=1 WHERE id='next'");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES ('t',1,1)",
    );
    check(sql);
  });
}

function film(
  sql: SqlStorage,
  day: number,
  exits: string,
  level: "own" | "medium" | "deep" = "own",
  offset = 0,
) {
  const own = level === "own";
  const fixture = `g${day}`;
  const id = own ? fixture : level + fixture;
  const at = start - day * 86400;
  if (own) {
    seedGame(sql, "t", id, day, {});
    sql.exec("UPDATE games SET home=1 WHERE id=?", id);
  }
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
    home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
    VALUES(?,'t',?,?,?,'game','staff','complete',0,0,?,?,?,?,?,'Wolves',?,'{}','{}',1,?)`,
    id,
    own ? id : null,
    fixture,
    level,
    at,
    at + 3600,
    own ? JSON.stringify(["local", "t"]) : JSON.stringify(["name", "bears"]),
    nameKey,
    own ? "Team t" : "Bears",
    own ? "home" : null,
    JSON.stringify(sample),
  );
  if (own)
    sql.exec(
      `INSERT INTO hone_numbers(job,person_id,number,goalie) VALUES
    (?1,'t-a',1,0),(?1,'t-b',2,0),(?1,'t-c',3,0),(?1,'t-d',4,0)`,
      id,
    );
  for (const [i, pressure] of [...exits].entries()) {
    const clip = `${id}-${i}`,
      time = i * 10 + 5 + offset;
    sql.exec(
      `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
      VALUES(?,?,?,'rink',?,?,?,95,?)`,
      clip,
      id,
      clip,
      time - 4,
      time + 4,
      time,
      start + 86400,
    );
    sql.exec(
      `INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at)
      VALUES(?,'home',?,?,0.98,?,?)`,
      clip,
      pressure === "1" ? "press1" : "press2",
      pressure === "?" ? null : i % 2,
      own ? 1 : null,
      time,
    );
    if (own)
      for (const [n, metric] of ["onTime", "touch", "finish"].entries()) {
        sql.exec(
          `INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at)
        VALUES(?,'home',?,1,0.99,?,?)`,
          clip,
          metric,
          n + 1,
          time,
        );
      }
  }
}
function series(sql: SqlStorage, exits = "2222") {
  for (const day of [1, 10, 90]) film(sql, day, exits);
}
function league(sql: SqlStorage) {
  sql.exec(
    `UPDATE games SET source='league',season_ref='s',opponent_ref='visitor'`,
  );
  sql.exec("UPDATE hone_jobs SET away_ref=?", leagueKey);
  sql.exec(`INSERT INTO league_teams(provider,league_ref,season_ref,league_team_ref,name,seen_at)
    VALUES('p','l','s','visitor','Wolves',0)`);
}

describe("Hone+ fixture identity", () => {
  it("invalidates corrections after completion and honors legacy ends and local team ids", () =>
    run((sql) => {
      series(sql);
      expect(advisory(sql)).toEqual(note);
      expect(current(sql)).toBe(true);
      const stamp = revision(sql);
      for (const [change, revert] of [
        ["home=0", "home=1"],
        ["starts_at=starts_at+1", "starts_at=starts_at-1"],
        ["ends_at=ends_at+60", "ends_at=ends_at-60"],
        ["opponent='Bears'", "opponent='Wolves'"],
        ["status='cancelled'", "status='final'"],
        ["kind='playoff'", "kind='game'"],
        ["archived_at=1", "archived_at=NULL"],
        ["team_id='u'", "team_id='t'"],
      ] as const) {
        sql.exec(`UPDATE games SET ${change} WHERE id='g1'`);
        expect(current(sql), change).toBe(false);
        expect(advisory(sql), change).toBeNull();
        expect(revision(sql), change).not.toBe(stamp);
        sql.exec(`UPDATE games SET ${revert} WHERE id='g1'`);
        expect(revision(sql), change).toBe(stamp);
      }
      sql.exec("UPDATE hone_jobs SET home_ref='t',ends_at=NULL");
      expect(advisory(sql)).toEqual(note);
      sql.exec("UPDATE hone_jobs SET home_ref='u'");
      expect(current(sql)).toBe(false);
      expect(advisory(sql)).toBeNull();
    }));
  it("requires a completed match for signals while preserving linked review before a result", () =>
    run((sql) => {
      series(sql);
      sql.exec("UPDATE games SET status='scheduled' WHERE id='g10'");
      expect(current(sql, "g10")).toBe(true);
      expect(advisory(sql)).toBeNull();
      sql.exec("UPDATE games SET status='final' WHERE id='g10'");
      sql.exec("UPDATE hone_jobs SET active=0 WHERE id='g1'");
      expect(advisory(sql)).toBeNull();
      sql.exec("UPDATE hone_jobs SET active=1 WHERE id='g1'");
      sql.exec("UPDATE games SET starts_at=starts_at-1 WHERE id='next'");
      expect(advisory(sql)).toEqual(note);
      sql.exec("UPDATE games SET starts_at=starts_at+2 WHERE id='next'");
      expect(advisory(sql)).toBeNull();
    }));

  it("cannot restore withdrawn matchup evidence by flipping the job state", () =>
    run((sql) => {
      series(sql);
      expect(advisory(sql)).toEqual(note);
      sql.exec("UPDATE hone_jobs SET state='withdrawn' WHERE id='g1'");
      expect(advisory(sql)).toBeNull();
      expect(
        sql.exec("SELECT id FROM hone_clips WHERE job='g1'").toArray(),
      ).toEqual([]);
      sql.exec("UPDATE hone_jobs SET state='complete' WHERE id='g1'");
      expect(advisory(sql)).toBeNull();
    }));
  it("requires the authoritative name and canonical reference on both sides of a match", () =>
    run((sql) => {
      series(sql);
      league(sql);
      const target = { id: "next", team_id: "t" };
      expect(resolvedOpponent(sql, target)).toBe(leagueKey);
      expect(advisory(sql)).toEqual(note);
      const initial = revision(sql);
      sql.exec("UPDATE games SET opponent='Bears' WHERE id='next'");
      expect(resolvedOpponent(sql, target)).toBe("");
      expect(advisory(sql)).toBeNull();
      expect(revision(sql)).not.toBe(initial);
      sql.exec(
        "UPDATE games SET opponent='Wolves',opponent_ref='other' WHERE id='next'",
      );
      expect(advisory(sql)).toBeNull();
      sql.exec("UPDATE games SET opponent_ref='visitor' WHERE id='next'");
      sql.exec("UPDATE games SET opponent='Bears' WHERE id='g1'");
      expect(current(sql)).toBe(false);
      sql.exec(
        "UPDATE games SET opponent='Wolves',edited=? WHERE id='g1'",
        JSON.stringify(["opponent"]),
      );
      expect(current(sql)).toBe(false);
      expect(advisory(sql)).toBeNull();
      sql.exec(
        "UPDATE games SET edited='[]',opponent_ref='other' WHERE id='g1'",
      );
      expect(current(sql)).toBe(false);
      sql.exec("UPDATE games SET opponent_ref='visitor' WHERE id='g1'");
      sql.exec("UPDATE league_teams SET name='Bears'");
      expect(advisory(sql)).toBeNull();
      expect(
        opponentKey({
          provider: "p",
          league_ref: "l",
          season_ref: "s",
          opponent_ref: "visitor",
          opponent: "Bears",
          opponent_team_id: null,
          edited: '["opponent"]',
        }),
      ).toBe("");
    }));
  it("invalidates a reassigned or unlinked jersey even if the trend stays the same", () =>
    run((sql) => {
      series(sql);
      const before = revision(sql);
      sql.exec("INSERT INTO people(id,name) VALUES('sub','Replacement')");
      sql.exec(
        "UPDATE hone_numbers SET person_id='sub' WHERE job='g1' AND number=2",
      );
      const reassigned = revision(sql);
      expect(reassigned).not.toBe(before);
      expect(advisory(sql)).toEqual(note);
      sql.exec("DELETE FROM hone_numbers WHERE person_id='sub'");
      expect(revision(sql)).not.toBe(reassigned);
      expect(advisory(sql)).toEqual(note);
    }));
  it("changes the staff revision on corrections and refuses a different team or disabled tier", () =>
    run((sql) => {
      series(sql);
      const before = revision(sql);
      sql.exec("UPDATE hone_jobs SET revision=revision+1 WHERE id='g10'");
      expect(revision(sql)).not.toBe(before);
      const corrected = revision(sql);
      sql.exec(
        "UPDATE hone_numbers SET disputed=1 WHERE job='g10' AND number=1",
      );
      expect(revision(sql)).not.toBe(corrected);
      expect(advisory(sql)).toBeNull();
      expect(matchupAdvisory(sql, "u", "next")).toBeNull();
      expect(linked(sql, { id: "g1", team_id: "u" })).toBe(false);
      sql.exec("UPDATE hone_numbers SET disputed=0");
      sql.exec("UPDATE team_hone SET plus_enabled=0");
      expect(advisory(sql)).toBeNull();
      expect(weights(sql)).toEqual(neutral);
      expect(revision(sql)).toBe("");
    }));
});

describe("Hone+ reviewed exits", () => {
  it.each(["one", "two"] as const)(
    "counts the %s-checker exits independently of the exit result",
    (pressure) =>
      run((sql) => {
        const ranking = () => modelVersion(sql, "t", "next", "ranking");
        const baseline = ranking();
        series(sql, pressure === "two" ? "2221" : "1112");
        expect(advisory(sql)).toEqual({ ...note, pressure, matched: 9 });
        const partial = revision(sql);
        sql.exec(
          "UPDATE hone_reads SET observed=0 WHERE metric IN ('press1','press2')",
        );
        expect(advisory(sql)).toEqual({ ...note, pressure, matched: 9 });
        expect(revision(sql)).toBe(partial);
        sql.exec(
          "UPDATE hone_reads SET metric=? WHERE metric IN ('press1','press2')",
          pressure === "two" ? "press2" : "press1",
        );
        expect(advisory(sql)).toEqual({ ...note, pressure });
        expect(revision(sql)).not.toBe(partial);
        expect(ranking()).toBe(baseline);
        expect(weights(sql)).toEqual(neutral);
      }),
  );
  it("keeps contrary, unclear and repeated observations out of the winning count", () =>
    run((sql) => {
      for (const day of [1, 2, 3]) {
        film(sql, day, "22221", "medium");
        film(sql, day, "12221", "deep", 0.25);
      }
      // One conflict per game leaves only 9 of 15 under two, below the adverse floor.
      expect(advisory(sql)).toBeNull();
      sql.exec(
        "UPDATE hone_reads SET metric='press2' WHERE clip IN ('deepg1-0','deepg2-0')",
      );
      expect(advisory(sql)).toEqual({
        ...note,
        attempts: 14,
        matched: 11,
        unclear: 1,
      });
      sql.exec("UPDATE hone_reads SET observed=NULL WHERE clip='deepg3-0'");
      expect(advisory(sql)).toEqual({
        ...note,
        attempts: 14,
        matched: 11,
        unclear: 1,
      });
    }));
  it("separates decisions exactly two seconds apart on the processor clock", () =>
    run((sql) => {
      for (const day of [1, 2, 3]) {
        film(sql, day, "222", "medium", 1.2);
        film(sql, day, "1", "deep", 3.2);
      }
      // 8.2 - 6.2 rounds just below two seconds in binary.
      expect(advisory(sql)).toEqual({ ...note, matched: 9 });
      sql.exec("UPDATE hone_reads SET at=8.199999 WHERE clip='deepg1-0'");
      expect(advisory(sql)).toBeNull();
    }));
  it("uses classified positive and negative outcomes as reviewed attempts without inferring season ability", () =>
    run((sql) => {
      series(sql);
      expect(advisory(sql)).toEqual(note);
      expect(weights(sql)).toEqual(neutral);
      sql.exec("UPDATE hone_reads SET metric='support' WHERE metric='onTime'");
      sql.exec("UPDATE hone_reads SET metric='retrieval' WHERE metric='touch'");
      expect(weights(sql)).toEqual(neutral);
      sql.exec(
        "UPDATE hone_jobs SET coverage=json_set(coverage,'$.complete',json('true'))",
      );
      expect(weights(sql)).toEqual(neutral);
      sql.exec("UPDATE hone_reads SET metric='press1' WHERE metric='press2'");
      expect(advisory(sql)).toEqual({ ...note, pressure: "one" });
    }));
  it.each([
    ["one dominant game", ["2222222222", "1", "1"]],
    ["too many unknowns", ["2222????????", "2222????????", "2222????????"]],
    ["unsafe adverse bound", ["2221?", "2221?", "2221?"]],
    [
      "fails after omitting the strongest game",
      ["222222", "2222111", "2222111"],
    ],
    ["too few attempts", ["2222", "2222", "222"]],
    ["too few games", ["222222", "222222"]],
  ] as const)("rejects %s", (_, examples) =>
    run((sql) => {
      for (const [i, exits] of examples.entries()) film(sql, i + 1, exits);
      expect(advisory(sql)).toBeNull();
      expect(weights(sql)).toEqual(neutral);
    }),
  );
  it("counts unclear exits against either trend and rechecks coverage after each omission", () =>
    run((sql) => {
      series(sql, "2222?");
      expect(advisory(sql)).toEqual({ ...note, unclear: 3 });
      sql.exec(
        "UPDATE hone_reads SET confidence=0.84 WHERE clip='g1-1' AND metric='press2'",
      );
      expect(advisory(sql)).toBeNull();
      sql.exec(
        "UPDATE hone_reads SET confidence=0.99,metric='press1' WHERE metric='press2'",
      );
      expect(advisory(sql)).toEqual({ ...note, pressure: "one", unclear: 3 });
      sql.exec("UPDATE hone_reads SET unit='[1,2]' WHERE metric='press1'");
      sql.exec(
        "UPDATE hone_numbers SET disputed=1 WHERE number=2 AND job='g1'",
      );
      expect(advisory(sql)).toBeNull();
    }));
  it("treats repeated source ids as one decision even when the reviewers cite distant frames", () =>
    run((sql) => {
      for (const day of [1, 4, 7]) {
        film(sql, day, "2222", "medium");
        film(sql, day, "2222", "deep", 3);
      }
      sql.exec(
        "UPDATE hone_clips SET source=replace(source,'deep','medium') WHERE job LIKE 'deep%'",
      );
      expect(advisory(sql)).toEqual(note);
      sql.exec("UPDATE hone_reads SET metric='press1' WHERE clip='deepg1-1'");
      expect(advisory(sql)).toBeNull();
    }));
  it("combines Medium and Deep without double counting angles, conflicting calls or swapped sides", () =>
    run((sql) => {
      for (const day of [3, 7, 15]) {
        film(sql, day, "22", "medium");
        film(sql, day, "22", "deep", 0.4);
      }
      expect(advisory(sql)).toBeNull();
      sql.exec(
        "UPDATE hone_clips SET start=start+20,end=end+20 WHERE job LIKE 'deep%'",
      );
      sql.exec("UPDATE hone_reads SET at=at+20 WHERE clip LIKE 'deep%'");
      expect(advisory(sql)).toEqual(note);
      sql.exec(
        "UPDATE hone_jobs SET home_ref=away_ref,away_ref=home_ref,home_name=away_name,away_name=home_name WHERE level='deep'",
      );
      expect(advisory(sql)).toBeNull();
      sql.exec("UPDATE hone_reads SET side='away' WHERE clip LIKE 'deep%'");
      expect(advisory(sql)).toEqual(note);
      expect(weights(sql)).toEqual(neutral);
    }));
});

const now = start - 300;
const preview = (sql: SqlStorage, at = now) =>
  matchupAdvisory(sql, "t", "next", at);
const watch = (sql: SqlStorage) => preview(sql)?.examples?.map((e) => e.watch);
function teamExits(sql: SqlStorage, exits = "2221") {
  series(sql, exits);
  sql.exec("UPDATE hone_reads SET jersey=NULL");
}
function scoutMarkers(sql: SqlStorage, side = "away", offset = 0) {
  sql.exec(
    `INSERT INTO hone_reads(clip,side,metric,observed,confidence,at)
    SELECT clip,?,'scout4',1,0.98,at+? FROM hone_reads WHERE metric='press2' AND clip LIKE 'medium%'`,
    side,
    offset,
  );
}

describe("Staff pressure examples", () => {
  it("links two different games and one contrasting exit with no personal fields", () =>
    run((sql) => {
      teamExits(sql);
      expect(advisory(sql)).toEqual({ ...note, matched: 9 });
      const advice = preview(sql);
      const current = evidence(sql, "t", now, undefined, true);
      expect(matchupAdvisory(sql, "t", "next", now, current)).toEqual(advice);
      expect(signalRevision(sql, "t", "next", now, current)).toBe(
        signalRevision(sql, "t", "next", now),
      );
      expect(advice).toEqual({
        ...note,
        matched: 9,
        examples: [
          {
            kind: "clip",
            subject: "team",
            key: "press2",
            pressure: "two",
            game: "g1",
            watch: "g1-0",
            startsAt: start - 86400,
            at: 5,
          },
          {
            kind: "clip",
            subject: "team",
            key: "press2",
            pressure: "two",
            game: "g10",
            watch: "g10-0",
            startsAt: start - 10 * 86400,
            at: 5,
          },
          {
            kind: "clip",
            subject: "team",
            key: "press1",
            pressure: "one",
            game: "g1",
            watch: "g1-3",
            startsAt: start - 86400,
            at: 35,
          },
        ],
      });
      for (const clip of advice?.examples ?? [])
        expect(
          clipLocation(sql, "t", now, undefined, true, nameKey, clip.watch)
            ?.job,
        ).toBe(clip.game);
      sql.exec("UPDATE hone_clips SET score=100 WHERE id='g1-1'");
      expect(watch(sql)).toEqual(["g1-1", "g10-0", "g1-3"]);
      sql.exec(
        "UPDATE hone_reads SET metric=CASE metric WHEN 'press2' THEN 'press1' ELSE 'press2' END WHERE metric IN ('press1','press2')",
      );
      expect(preview(sql)?.examples?.map((e) => e.pressure)).toEqual([
        "one",
        "one",
        "two",
      ]);
    }));

  it("expires examples at the boundary without aging the counts or the automatic draft key", () =>
    run((sql) => {
      teamExits(sql);
      const ranking = modelVersion(sql, "t", "next", "ranking");
      sql.exec("UPDATE hone_clips SET expires=? WHERE id='g1-0'", now);
      const before = signalRevision(sql, "t", "next", now - 1);
      expect(signalRevision(sql, "t", "next", now - 2)).toBe(before);
      expect(preview(sql, now - 1)?.examples?.[0]?.watch).toBe("g1-0");
      expect(watch(sql)).toEqual(["g1-1", "g10-0", "g1-3"]);
      expect(signalRevision(sql, "t", "next", now)).not.toBe(before);
      expect(
        clipLocation(sql, "t", now, undefined, true, nameKey, "g1-0"),
      ).toBeNull();
      sql.exec("UPDATE hone_clips SET expires=? WHERE job<>'g1'", now);
      expect(watch(sql)).toEqual(["g1-1", "g1-2", "g1-3"]);
      sql.exec("UPDATE hone_clips SET expires=?", now);
      expect(preview(sql)).toEqual({ ...note, matched: 9 });
      expect(modelVersion(sql, "t", "next", "ranking")).toBe(ranking);
      expect(weights(sql)).toEqual(neutral);
    }));

  it("does not turn private, nearby or disputed decisions into team film", () =>
    run((sql) => {
      series(sql);
      expect(preview(sql)).toEqual(note);
      sql.exec("UPDATE hone_reads SET jersey=NULL WHERE metric='press2'");
      expect(preview(sql)).toEqual(note);
      sql.exec("UPDATE hone_reads SET jersey=NULL WHERE clip='g1-0'");
      expect(watch(sql)).toEqual(["g1-0"]);
      sql.exec("UPDATE hone_clips SET start=6 WHERE id='g1-1'");
      sql.exec(
        "UPDATE hone_reads SET at=7 WHERE clip='g1-1' AND metric='touch'",
      );
      expect(preview(sql)).toEqual(note);
      sql.exec(
        "UPDATE hone_numbers SET disputed=1 WHERE job='g1' AND number=2",
      );
      expect(preview(sql)).toEqual(note);
      sql.exec(
        "UPDATE hone_reads SET unit='[1,2]' WHERE clip='g1-0' AND metric='press2'",
      );
      expect(preview(sql)).toBeNull();
    }));

  it("omits group-only dates missing from the team film destination", () =>
    run((sql) => {
      for (let day = 1; day <= 11; day++) film(sql, day, "222");
      sql.exec("UPDATE hone_reads SET jersey=NULL WHERE clip LIKE 'g11-%'");
      const report = evidence(sql, "t", now, undefined, true);
      expect(report.group?.find((f) => f.key === "press2")?.games[0]?.id).toBe(
        "g11",
      );
      expect(
        report.team.find((f) => f.key === "press2")?.games.map((g) => g.id),
      ).not.toContain("g11");
      expect(preview(sql)).toEqual({
        ...note,
        attempts: 33,
        matched: 33,
        games: 11,
      });
      sql.exec("UPDATE hone_jobs SET active=0 WHERE id='g1'");
      expect(watch(sql)).toEqual(["g11-0", "g11-1"]);
    }));

  it("binds the published decision time even when the counts and job revision stay fixed", () =>
    run((sql) => {
      teamExits(sql);
      const before = signalRevision(sql, "t", "next", now);
      const automatic = modelVersion(sql, "t", "next", "ranking");
      sql.exec(
        "UPDATE hone_reads SET at=5.125 WHERE clip='g1-0' AND metric='press2'",
      );
      expect(preview(sql)?.examples?.[0]).toMatchObject({
        at: 5.125,
        watch: "g1-0",
      });
      expect(signalRevision(sql, "t", "next", now)).not.toBe(before);
      expect(modelVersion(sql, "t", "next", "ranking")).toBe(automatic);
      for (const at of [0, NaN, Infinity, now - 91 * 86400])
        expect(preview(sql, at)).toEqual({ ...note, matched: 9 });
    }));

  it("requires the opponent's own published scouting marker and uses the current fixture alias", () =>
    run((sql) => {
      for (const day of [1, 2, 3]) {
        film(sql, day, "2222", "medium");
        film(sql, day, "2222", "deep", 0.4);
      }
      expect(preview(sql)).toEqual(note);
      expect(
        clipLocation(sql, "t", now, undefined, true, nameKey, "mediumg1-0"),
      ).toBeNull();
      scoutMarkers(sql, "home");
      expect(preview(sql)).toEqual(note);
      scoutMarkers(sql, "away", 1);
      expect(preview(sql)).toEqual(note);
      sql.exec("UPDATE hone_reads SET at=at-1 WHERE side='away'");
      const examples = preview(sql)?.examples;
      expect(examples?.map((e) => e.watch)).toEqual([
        "mediumg1-0",
        "mediumg2-0",
      ]);
      expect(examples?.[0]).toEqual({
        kind: "clip",
        subject: "scout",
        opponent: nameKey,
        key: "scout4",
        pressure: "two",
        game: "deepg1",
        watch: "mediumg1-0",
        startsAt: start - 86400,
        at: 5,
      });
      expect(
        clipLocation(sql, "t", now, undefined, true, nameKey, "mediumg1-0")
          ?.job,
      ).toBe("mediumg1");
      expect(
        clipLocation(sql, "t", now, undefined, false, undefined, "mediumg1-0"),
      ).toBeNull();
      sql.exec("UPDATE hone_jobs SET active=0 WHERE level='deep'");
      expect(preview(sql)?.examples?.[0]?.game).toBe("mediumg1");
      sql.exec("UPDATE hone_reads SET observed=NULL WHERE side='away'");
      expect(preview(sql)).toEqual(note);
    }));

  it("mixes eligible team and scouting film without treating a lone contrary clip as support", () =>
    run((sql) => {
      film(sql, 1, "2221");
      film(sql, 2, "2221", "medium");
      film(sql, 3, "2221", "deep");
      sql.exec("UPDATE hone_reads SET jersey=NULL");
      scoutMarkers(sql);
      expect(watch(sql)).toEqual(["g1-0", "mediumg2-0", "g1-3"]);
      sql.exec("UPDATE hone_clips SET expires=? WHERE id<>'g1-3'", now);
      const row = preview(sql);
      expect(row).toMatchObject({ ...note, matched: 9 });
      expect(row?.examples?.map((e) => [e.watch, e.pressure])).toEqual([
        ["g1-3", "one"],
      ]);
    }));

  it("cannot illustrate a disagreement with the surviving angle or an expired contrary read", () =>
    run((sql) => {
      for (const day of [1, 2, 3]) {
        film(sql, day, "22222", "medium");
        film(sql, day, "12222", "deep", 0.5);
      }
      scoutMarkers(sql);
      sql.exec("UPDATE hone_clips SET expires=? WHERE job LIKE 'deep%'", now);
      expect(watch(sql)).toEqual(["mediumg1-1", "mediumg2-1"]);
      expect(preview(sql)).toMatchObject({ ...note, unclear: 3 });
      sql.exec("UPDATE hone_clips SET expires=? WHERE id NOT LIKE '%-0'", now);
      expect(preview(sql)).toEqual({ ...note, unclear: 3 });
    }));

  it("keeps the role, team grant and corrections on the existing read and playback paths", () =>
    run((sql) => {
      teamExits(sql);
      const staffRead = (role: "captain" | "alternate" | "player" | null) => {
        const team = coachingAccess(
          sql,
          { access: { manager: true }, actorId: "staff", rank: () => role },
          "gameday",
          "t",
          true,
        );
        return matchupAdvisory(sql, team, "next", now);
      };
      for (const role of ["captain", "alternate"] as const)
        expect(staffRead(role)?.examples?.[0]?.watch).toBe("g1-0");
      expect(() => staffRead("player")).toThrow("Team unavailable");
      expect(() => staffRead(null)).toThrow("Team unavailable");
      expect(matchupAdvisory(sql, "u", "next", now)).toBeNull();
      expect(
        clipLocation(sql, "u", now, undefined, true, nameKey, "g1-0"),
      ).toBeNull();
      sql.exec("UPDATE games SET opponent='Other' WHERE id='g1'");
      expect(staffRead("captain")).toBeNull();
      expect(
        clipLocation(sql, "t", now, undefined, true, nameKey, "g1-0"),
      ).toBeNull();
      sql.exec("UPDATE games SET opponent='Wolves' WHERE id='g1'");
      sql.exec("UPDATE team_hone SET plus_granted=0");
      expect(preview(sql)).toBeNull();
      expect(evidence(sql, "t", now, undefined, true).team).toEqual([]);
      expect(
        clipLocation(sql, "t", now, undefined, true, nameKey, "g1-0"),
      ).toBeNull();
    }));

  it("binds the real staff draft to examples and drops them on a manager-only read", () =>
    run((sql) => {
      teamExits(sql);
      sql.exec(
        "UPDATE rosters SET generator=?,state='draft',published_slots=NULL WHERE game_id='next'",
        SMARTMATCH_GENERATOR,
      );
      const snapshot = (role: "captain" | "alternate" | "player" | null) =>
        gamedayGame(
          sql,
          { discordId: "staff", manager: true, rank: () => role },
          "next",
          null,
          "America/Los_Angeles",
          now,
        );
      const draft = (role: "captain" | "alternate") => {
        const data = snapshot(role);
        return data && "draftInsights" in data ? data.draftInsights : null;
      };
      const before = draft("captain");
      expect(before?.matchup).toEqual(preview(sql));
      expect(draft("alternate")?.matchup).toEqual(before?.matchup);
      for (const role of ["player", null] as const)
        expect(snapshot(role)).not.toHaveProperty("draftInsights");
      sql.exec("UPDATE hone_clips SET expires=? WHERE id='g1-0'", now);
      const after = draft("captain");
      expect(after?.matchup?.examples?.[0]?.watch).toBe("g1-1");
      expect(after?.evidenceVersion).not.toBe(before?.evidenceVersion);
      expect(after?.revision).toBe(before?.revision);
    }));
});

// Synthetic census rows exercise the future gate independently of the clip
// reviewer. The production writer never claims a census or emits these events.
function census(
  sql: SqlStorage,
  options: {
    exits?: string;
    us?: string;
    peers?: string;
    proxy?: boolean;
  } = {},
) {
  series(sql, "1111");
  league(sql);
  const events = [];
  for (const [i, exit] of [...(options.exits ?? "2222")].entries()) {
    events.push({
      event: `exit-${i}`,
      side: "home",
      metric: exit === "1" ? "press1" : "press2",
      result: exit === "?" ? "unknown" : "miss",
      number: 1,
    });
  }
  for (const [number, role, criterion] of [
    [1, "F", "support"],
    [2, "F", "support"],
    [3, "D", "retrieval"],
    [4, "D", "retrieval"],
  ] as const) {
    const metric = options.proxy
      ? criterion === "support"
        ? "onTime"
        : "touch"
      : criterion;
    const values =
      number % 2 === 1 ? (options.us ?? "111111") : (options.peers ?? "000000");
    for (const [i, result] of [...values].entries()) {
      events.push({
        event: `${metric}-${number}-${i}`,
        metric,
        side: "home",
        number,
        role,
        confirmed: true,
        result: result === "1" ? "met" : result === "0" ? "miss" : "unknown",
      });
    }
  }
  const report = {
    ...sample,
    sample: "census",
    strength: "5v5",
    approved: true,
    complete: true,
    rubric: "v1",
    events,
  };
  sql.exec("UPDATE hone_jobs SET coverage=?", JSON.stringify(report));
  return report;
}

describe("Hone+ measured opportunity gate", () => {
  it("keeps both an approved census and its ranking key unchanged by advisory corrections", () =>
    run((sql) => {
      census(sql);
      const measured = weights(sql);
      const automatic = modelVersion(sql, "t", "next", "ranking");
      const staff = modelVersion(sql, "t", "next");
      expect(measured.pressure).toBe("two");
      sql.exec(
        "UPDATE hone_reads SET metric='press2' WHERE metric='press1' AND clip LIKE '%-3'",
      );
      expect(advisory(sql)).toEqual({ ...note, pressure: "one", matched: 9 });
      expect(modelVersion(sql, "t", "next")).not.toBe(staff);
      expect(modelVersion(sql, "t", "next", "ranking")).toBe(automatic);
      expect(weights(sql)).toEqual(measured);
    }));

  it("separates selected clips from a comparable five-on-five census and confirmed skater roles", () =>
    run((sql) => {
      const report = census(sql);
      expect(advisory(sql)).toEqual({ ...note, pressure: "one" });
      expect(weights(sql)).toEqual({
        pressure: "two",
        attempts: 12,
        games: 3,
        support: ["t-a"],
        retrieval: ["t-c"],
        finish: [],
        roles: {
          F: { support: ["t-a"], retrieval: [], finish: [] },
          D: { support: [], retrieval: ["t-c"], finish: [] },
        },
      });
      for (const patch of [
        { approved: false },
        { strength: "5v4" },
        { mode: "clips" },
        { complete: false },
        { sample: "highlights" },
        { rubric: "v2" },
        { events: [...report.events, report.events[0]] },
        { events: undefined },
      ]) {
        sql.exec(
          "UPDATE hone_jobs SET coverage=? WHERE id='g1'",
          JSON.stringify({ ...report, ...patch }),
        );
        expect(weights(sql), JSON.stringify(Object.keys(patch))).toEqual(
          neutral,
        );
      }
      sql.exec(
        "UPDATE hone_jobs SET coverage=? WHERE id='g1'",
        JSON.stringify(report),
      );
      sql.exec("UPDATE games SET ends_at=ends_at-60 WHERE id='g10'");
      expect(weights(sql)).toEqual(neutral);
      sql.exec("UPDATE games SET ends_at=ends_at+60 WHERE id='g10'");
      sql.exec("UPDATE games SET home=NULL WHERE id='next'");
      expect(weights(sql)).toEqual(neutral);
      sql.exec(
        "UPDATE games SET home=1,opponent_ref='elsewhere' WHERE id='next'",
      );
      expect(weights(sql)).toEqual(neutral);
    }));
  it.each([
    ["on-time and wall reception proxies", { proxy: true }],
    ["eight or fewer successes", { us: "11" }],
    ["no comparable peers", { peers: "" }],
    ["a small advantage over role peers", { us: "1110", peers: "11100" }],
    ["unclear attempts", { us: "1111??" }],
    ["unclear peer outcomes", { peers: "00??" }],
    ["equally successful peers", { peers: "111111" }],
  ] as const)("abstains on %s", (_, options) =>
    run((sql) => {
      census(sql, options);
      expect(weights(sql)).toEqual(neutral);
    }),
  );
  it("requires role evidence on each game, independently of pressure and of training", () =>
    run((sql) => {
      census(sql);
      sql.exec(
        "UPDATE hone_numbers SET disputed=1 WHERE number=1 AND job='g1'",
      );
      expect(weights(sql)).toMatchObject({
        pressure: null,
        support: [],
        retrieval: ["t-c"],
      });
      sql.exec("UPDATE hone_numbers SET disputed=0");
      sql.exec(
        "UPDATE rosters SET published_slots=replace(published_slots,'L1W1','P2L') WHERE game_id='g1'",
      );
      expect(weights(sql)).toMatchObject({
        pressure: null,
        support: [],
        retrieval: ["t-c"],
      });
      sql.exec(
        "UPDATE rosters SET published_slots=replace(published_slots,'P2L','L1W1') WHERE game_id='g1'",
      );
      sql.exec("UPDATE hone_numbers SET goalie=1 WHERE number=3");
      expect(weights(sql)).toMatchObject({
        pressure: null,
        support: ["t-a"],
        retrieval: [],
      });
      sql.exec("UPDATE hone_numbers SET goalie=0");
      sql.exec("INSERT INTO lineup_excluded VALUES('t-a',0,0)");
      expect(advisory(sql)).toBeNull();
      expect(weights(sql)).toMatchObject({ pressure: null, support: [] });
    }));
  it("does not let a valid skill profile rescue an unstable opponent trend", () =>
    run((sql) => {
      const report = census(sql, { exits: "2222111" });
      const stronger = report.events.map((e) =>
        e.metric === "press1" ? { ...e, metric: "press2" } : e,
      );
      sql.exec(
        "UPDATE hone_jobs SET coverage=? WHERE id='g1'",
        JSON.stringify({ ...report, events: stronger }),
      );
      expect(weights(sql)).toMatchObject({
        pressure: null,
        support: ["t-a"],
        retrieval: ["t-c"],
      });
      sql.exec(
        "UPDATE hone_jobs SET coverage=?",
        JSON.stringify({ ...report, events: stronger }),
      );
      expect(weights(sql).pressure).toBe("two");
      sql.exec("UPDATE games SET status='scheduled' WHERE id='g10'");
      expect(weights(sql)).toEqual(neutral);
    }));
  it("invalidates the staff revision when a linked pressure changes with no change to the job counter", () =>
    run((sql) => {
      series(sql);
      const old = revision(sql);
      sql.exec(
        "UPDATE hone_reads SET confidence=0.4 WHERE clip='g1-0' AND metric='press2'",
      );
      expect(revision(sql)).not.toBe(old);
      sql.exec("UPDATE hone_reads SET confidence=0.98");
      expect(revision(sql)).toBe(old);
      sql.exec("INSERT INTO lineup_excluded VALUES('t-a',0,0)");
      expect(advisory(sql)).toBeNull();
      expect(revision(sql)).not.toBe(old);
    }));
});
