import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { iceRoster } from "../src/team/coaching/ice-roster";
import { shirtColors } from "../src/team/coaching/replay-print";
import { teamModule } from "../src/team/module";
import { workshop } from "./helpers";
import { outbound } from "./setup";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const run = (fn: (sql: SqlStorage) => void) =>
  runInDurableObject(workshop(), (_, { storage }) => fn(storage.sql));

const sky = "#74c3e9";
const red = "#ce0e2d";
const white = "#ececee";
const zero = { number: 0, color: 14 };
const linked = { ...zero, personId: "t-a" };
const redZero = { number: 0, color: 4 };
const other = { number: 8, color: 1 };

function shirts(sql: SqlStorage, team = "t", home = sky, away = white) {
  sql.exec(
    "UPDATE teams SET jerseys=? WHERE id=?",
    JSON.stringify({
      jerseyColors: {
        home: { primary: home, secondary: red },
        away: { primary: away, secondary: "#1258cf" },
      },
      loginJersey: "app",
    }),
    team,
  );
}

function roster(sql: SqlStorage, ref: string, value: string, team = "t") {
  sql.exec(
    `INSERT INTO league_roster(provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,first_seen,last_seen)
     VALUES('p','l','s',?,?,?,1,1)`,
    `mine-${team}`,
    ref,
    value,
  );
}

function club(sql: SqlStorage, team = "t") {
  seedTeam(sql, team);
  shirts(sql, team);
  sql.exec(
    `INSERT INTO profiles(discord_id,person_id)
     SELECT 'account-'||person_id,person_id FROM team_players WHERE team_id=?`,
    team,
  );
  roster(sql, `ref-${team}-a`, "00", team);
}

function register(sql: SqlStorage, player: string, value: string, team = "t") {
  sql.exec(
    "UPDATE people SET team_id=?,number=? WHERE id=?",
    team,
    value,
    player,
  );
  sql.exec("UPDATE profiles SET registered_at=1 WHERE person_id=?", player);
}

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(() => run((sql) => club(sql)));
afterEach(() => expect(outbound).not.toHaveBeenCalled());

it("resolves active league links including #00 without Going or a position inference", () =>
  run((sql) => {
    roster(sql, "ref-t-b", "8");
    sql.exec(`DELETE FROM team_players;
      UPDATE league_roster SET position='G' WHERE player_ref='ref-t-a';
      INSERT INTO player_kinds VALUES('t-b','t','goalie','self','test',1)`);
    const prints = Object.freeze([
      other,
      redZero,
      zero,
      zero,
      { number: 7, color: 14 },
    ]);
    const expected = [linked, { ...other, personId: "t-b" }];
    expect(iceRoster(sql, "t", prints)).toStrictEqual(expected);
    expect(iceRoster(sql, "t", prints.toReversed())).toStrictEqual(expected);
    expect(iceRoster(sql, "t", [])).toEqual([]);
    expect(iceRoster(sql, "t", [redZero])).toEqual([]);
  }));

it("matches different clubs on their own color and withholds a shared print across clubs", () =>
  run((sql) => {
    club(sql, "u");
    shirts(sql, "u", red);
    const prints = [zero, redZero];
    expect(iceRoster(sql, "t", prints)).toEqual([linked]);
    expect(iceRoster(sql, "u", prints)).toEqual([
      { ...redZero, personId: "u-a" },
    ]);
    shirts(sql, "u", "#80d9ff");
    expect(iceRoster(sql, "t", prints)).toEqual([]);
    expect(iceRoster(sql, "u", prints)).toEqual([]);
    sql.exec("UPDATE teams SET archived_at=2 WHERE id='u'");
    expect(iceRoster(sql, "t", prints)).toEqual([linked]);
    expect(iceRoster(sql, "u", prints)).toEqual([]);
  }));

it("allows one primary per number, ignoring trim and other skaters' colors", () =>
  run((sql) => {
    const away = { number: 0, color: 1 };
    const blue = { number: 0, color: 9 };
    expect(iceRoster(sql, "t", [zero, blue, redZero, other])).toEqual([linked]);
    expect(iceRoster(sql, "t", [away, blue])).toEqual([
      { ...away, personId: "t-a" },
    ]);
    expect(iceRoster(sql, "t", [zero, away, zero])).toEqual([]);
    expect(iceRoster(sql, "t", [away, zero, away])).toEqual([]);
    // The publication caller may keep only the first 50 candidate prints.
    const others = Array.from({ length: 50 }, (_, i) => ({
      number: i + 1,
      color: 14,
    }));
    expect(iceRoster(sql, "t", [zero, ...others, away])).toEqual([]);
    expect(iceRoster(sql, "t", [redZero, blue])).toEqual([]);
  }));

it("requires valid number and color observations without coercion or key aliases", () =>
  run((sql) => {
    const invalid = [-1, 0.1, 100, NaN, Infinity, "0", null, false];
    const prints = [
      ...invalid.map((number) => ({ number, color: 14 })),
      ...[...invalid, 0, 17, 14.1, "14"].map((color) => ({ number: 0, color })),
      { number: 100, color: 13 },
    ];
    expect(iceRoster(sql, "t", prints as (typeof zero)[])).toEqual([]);
  }));

it("counts unlinked, conflicted and disconnected duplicates before resolving owners", () =>
  run((sql) => {
    roster(sql, "ref-t-b", "0");
    expect(iceRoster(sql, "t", [zero])).toEqual([]);
    sql.exec("DELETE FROM profiles WHERE person_id='t-b'");
    expect(iceRoster(sql, "t", [zero])).toEqual([]);
    sql.exec(
      "UPDATE player_league_links SET conflict='review' WHERE person_id='t-b'",
    );
    expect(iceRoster(sql, "t", [zero])).toEqual([]);
    sql.exec("DELETE FROM player_league_links WHERE person_id='t-b'");
    expect(iceRoster(sql, "t", [zero])).toEqual([]);
    sql.exec(
      "UPDATE league_roster SET removed_at=2 WHERE player_ref='ref-t-b'",
    );
    expect(iceRoster(sql, "t", [zero])).toEqual([linked]);
  }));

it("prefers the linked number even when the person's stored number differs", () =>
  run((sql) => {
    register(sql, "t-a", "8");
    expect(iceRoster(sql, "t", [zero, other])).toEqual([linked]);
    expect(iceRoster(sql, "t", [other])).toEqual([]);
    roster(sql, "ref-t-b", "08");
    expect(iceRoster(sql, "t", [other])).toEqual([
      { ...other, personId: "t-b" },
    ]);
    sql.exec(
      "UPDATE player_league_links SET conflict='pending' WHERE person_id='t-a'",
    );
    expect(iceRoster(sql, "t", [zero, other])).toEqual([
      { ...other, personId: "t-b" },
    ]);
  }));

it("requires a registered, explicitly bound profile plus independent current membership", () =>
  run((sql) => {
    const match = [{ ...other, personId: "t-b" }];
    sql.exec("UPDATE people SET number='08',team_id='t' WHERE id='t-b'");
    expect(iceRoster(sql, "t", [other])).toEqual([]);
    register(sql, "t-b", "08");
    expect(iceRoster(sql, "t", [other])).toEqual(match);
    sql.exec("DELETE FROM team_players WHERE person_id='t-b'");
    expect(iceRoster(sql, "t", [other])).toEqual([]);
    sql.exec(`INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES('t','team-role','staff',1);
      UPDATE profiles SET roles='["team-role"]' WHERE person_id='t-b'`);
    expect(iceRoster(sql, "t", [other])).toEqual(match);
    sql.exec("UPDATE team_roles SET conflict='review'");
    expect(iceRoster(sql, "t", [other])).toEqual([]);
    roster(sql, "ref-t-b", "");
    expect(iceRoster(sql, "t", [other])).toEqual(match);
    sql.exec("UPDATE people SET team_override='Team t' WHERE id='t-b'");
    expect(iceRoster(sql, "t", [other])).toEqual([]);
    sql.exec("UPDATE people SET team_id=NULL,team_override='' WHERE id='t-b'");
    expect(iceRoster(sql, "t", [other])).toEqual([]);
  }));

it("vetoes a profile and a roster wearer claiming the same number, even if one lacks an account", () =>
  run((sql) => {
    register(sql, "t-b", "0");
    expect(iceRoster(sql, "t", [zero])).toEqual([]);
    sql.exec("DELETE FROM player_league_links WHERE person_id='t-a'");
    expect(iceRoster(sql, "t", [zero])).toEqual([]);
    sql.exec("DELETE FROM league_roster");
    expect(iceRoster(sql, "t", [zero])).toEqual([{ ...zero, personId: "t-b" }]);
    register(sql, "t-c", "00");
    expect(iceRoster(sql, "t", [zero])).toEqual([]);
    sql.exec(`DELETE FROM profiles WHERE person_id='t-c';
      UPDATE people SET origin='manual',team_id=NULL WHERE id='t-c'`);
    expect(iceRoster(sql, "t", [zero])).toEqual([]);
  }));

// Same synthetic reference swatches as video/tests/test_sweater.py. Each
// configured hue must admit exactly its processor code and no other code.
it("separates the processor's sixteen sweater shades across all 256 pairs", () =>
  run((sql) => {
    const swatches = [
      white,
      "#151718",
      "#797e84",
      red,
      "#fe7917",
      "#ffe728",
      "#007e42",
      "#008484",
      "#1258cf",
      "#162b51",
      "#61428d",
      "#ed6aad",
      "#78132d",
      sky,
      "#e9ad27",
      "#a0e321",
    ];
    expect(swatches).toHaveLength(shirtColors.length - 1);
    for (const [index, hex] of swatches.entries()) {
      shirts(sql, "t", hex, hex);
      for (let color = 1; color < shirtColors.length; color++) {
        const result = iceRoster(sql, "t", [{ number: 0, color }]);
        expect(result, `${hex} vs ${shirtColors[color]}`).toEqual(
          color === index + 1 ? [{ ...linked, color }] : [],
        );
      }
    }
  }));

it("keeps Light blue distinct from Blue, Navy and uncertain swatches", () =>
  run((sql) => {
    const blues = [zero, { number: 0, color: 9 }, { number: 0, color: 10 }];
    for (const primary of [sky, "#80D9FF", "#87ceeb", "#add8e6"]) {
      shirts(sql, "t", primary);
      expect(iceRoster(sql, "t", blues)).toEqual([linked]);
      expect(iceRoster(sql, "t", blues.slice(1))).toEqual([]);
    }
    for (const primary of ["#1258cf", "#162b51", "#043254", "#1f345c"]) {
      shirts(sql, "t", primary);
      expect(iceRoster(sql, "t", [zero])).toEqual([]);
    }
    // Blue at the navy brightness boundary, washed-out tinted gray, and
    // the gaps on the teal and purple sides of the blue hue range.
    for (const primary of [
      "#103f80",
      "#c0d8ea",
      "#36c1e5",
      "#1c14fd",
      "#25acdb",
    ]) {
      shirts(sql, "t", primary, primary);
      for (let color = 1; color < shirtColors.length; color++)
        expect(iceRoster(sql, "t", [{ number: 0, color }]), primary).toEqual(
          [],
        );
    }
  }));

it("keeps a profile number local and disallows ambiguous role data or conflicted links", () =>
  run((sql) => {
    club(sql, "u");
    shirts(sql, "u", red);
    register(sql, "t-b", "08", "u");
    expect(iceRoster(sql, "t", [other])).toEqual([]);
    expect(iceRoster(sql, "u", [other])).toEqual([]);
    register(sql, "t-b", "8");
    sql.exec(`DELETE FROM team_players WHERE person_id='t-b';
      INSERT INTO team_roles VALUES('t','role','staff',1,NULL)`);
    for (const roles of ["[", '"role"', '{"other":"role"}', '["other"]']) {
      sql.exec("UPDATE profiles SET roles=? WHERE person_id='t-b'", roles);
      expect(iceRoster(sql, "t", [other])).toEqual([]);
    }
    sql.exec(`UPDATE profiles SET roles='["role"]' WHERE person_id='t-b';
      INSERT INTO player_kinds VALUES('t-b','','goalie','self','test',1)`);
    expect(iceRoster(sql, "t", [other])).toEqual([
      { ...other, personId: "t-b" },
    ]);
    sql.exec(
      "UPDATE team_league_links SET conflict='review' WHERE team_id='t'",
    );
    expect(iceRoster(sql, "t", [zero, other])).toEqual([]);
  }));

it("rejects a competing reference before discarding its duplicate number", () =>
  run((sql) => {
    register(sql, "t-a", "88");
    roster(sql, "ref-t-b", "08");
    sql.exec(`INSERT INTO team_league_links(team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at)
      VALUES('t','p','second','s','other','staff',0);
      INSERT INTO player_league_links(person_id,provider,league_ref,player_ref,confirmed_by,confirmed_at)
      VALUES('t-a','p','second','alt','staff',0);
      INSERT INTO league_roster(provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,first_seen,last_seen)
      VALUES('p','second','s','other','alt','8',1,1)`);
    const prints = [zero, other, { number: 88, color: 14 }];
    expect(iceRoster(sql, "t", prints)).toEqual([]);
    sql.exec(
      "UPDATE team_league_links SET confirmed_at=1 WHERE league_ref='l'",
    );
    expect(iceRoster(sql, "t", prints)).toEqual([
      linked,
      { ...other, personId: "t-b" },
    ]);
  }));

it("rechecks departure, merging and disconnection after Workshop eviction", async () => {
  await run((sql) => {
    register(sql, "t-b", "8");
    expect(iceRoster(sql, "t", [zero, other])).toHaveLength(2);
    sql.exec(
      `INSERT INTO members(id,name,left_at) VALUES('account-t-a','A',2),('account-t-b','B',2)`,
    );
  });
  await evictDurableObject(workshop());
  await run((sql) => {
    expect(iceRoster(sql, "t", [zero, other])).toEqual([]);
    sql.exec("UPDATE members SET left_at=NULL");
    expect(iceRoster(sql, "t", [zero, other])).toHaveLength(2);
    sql.exec("UPDATE people SET merged_into='t-d' WHERE id IN ('t-a','t-b')");
    expect(iceRoster(sql, "t", [zero, other])).toEqual([]);
    sql.exec(`UPDATE people SET merged_into=NULL;
      DELETE FROM profiles WHERE person_id IN ('t-a','t-b')`);
    expect(iceRoster(sql, "t", [zero, other])).toEqual([]);
  });
});

it("withholds unsupported configurations and older Workshops even for a bound member", () =>
  run((sql) => {
    register(sql, "t-b", "8");
    expect(iceRoster(sql, "missing", [zero, other])).toEqual([]);
    for (const stored of [
      null,
      "{",
      "{}",
      '{"jerseyColors":{"home":{"primary":"#74c3e9"}},"loginJersey":"app"}',
    ]) {
      sql.exec(
        "UPDATE teams SET name='Light blue',label_color=?,jerseys=? WHERE id='t'",
        sky,
        stored,
      );
      expect(iceRoster(sql, "t", [zero, other])).toEqual([]);
    }
    shirts(sql);
    sql.exec("DROP VIEW hone_team_jerseys");
    expect(iceRoster(sql, "t", [zero, other])).toEqual([]);
  }));

it("uses only reads and leaves the caller's prints intact", () =>
  run((sql) => {
    const previous = sql.exec("SELECT total_changes() AS changes").one();
    const prints = Object.freeze([Object.freeze({ ...zero })]);
    const first = iceRoster(sql, "t", prints);
    expect(first).toStrictEqual([linked]);
    first.length = 0;
    expect(iceRoster(sql, "t", prints)).toStrictEqual([linked]);
    expect(sql.exec("SELECT total_changes() AS changes").one()).toEqual(
      previous,
    );
  }));

it("withholds a profile shortcut around a malformed league number or conflicted player", () =>
  run((sql) => {
    register(sql, "t-b", "8");
    roster(sql, "ref-t-b", "8?");
    expect(iceRoster(sql, "t", [other])).toEqual([]);
    sql.exec(`UPDATE league_roster SET roster_number='' WHERE player_ref='ref-t-b';
      UPDATE player_league_links SET conflict='review' WHERE person_id='t-b'`);
    expect(iceRoster(sql, "t", [other])).toEqual([]);
  }));

it("supports explicit profiles on a current team without a league and rejects invalid numbers", () =>
  run((sql) => {
    sql.exec("DELETE FROM team_league_links");
    for (const number of [
      "",
      " ",
      "-1",
      " 0",
      "0.0",
      "000",
      "+8",
      "08 ",
      "100",
    ]) {
      register(sql, "t-b", number);
      expect(iceRoster(sql, "t", [zero, other])).toEqual([]);
    }
    register(sql, "t-b", "00");
    expect(iceRoster(sql, "t", [zero])).toEqual([{ ...zero, personId: "t-b" }]);
  }));

it("never converts another club's matching profile into a local match", () =>
  run((sql) => {
    club(sql, "u");
    register(sql, "u-b", "08", "u");
    expect(iceRoster(sql, "t", [other])).toEqual([]);
    expect(iceRoster(sql, "u", [other])).toEqual([
      { ...other, personId: "u-b" },
    ]);
    roster(sql, "ref-t-b", "8");
    expect(iceRoster(sql, "t", [other])).toEqual([]);
    expect(iceRoster(sql, "u", [other])).toEqual([]);
    sql.exec("UPDATE people SET team_id=NULL WHERE id='u-b'");
    expect(iceRoster(sql, "t", [other])).toEqual([
      { ...other, personId: "t-b" },
    ]);
    expect(iceRoster(sql, "u", [other])).toEqual([]);
  }));
