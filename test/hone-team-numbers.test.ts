import { runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { registrationTeams } from "../src/player/registration";
import { applyPractice, practiceState } from "../src/team/coaching/practice";
import { teamNumbers } from "../src/team/coaching/team-numbers";
import { type CoachingActor, honeView } from "../src/team/coaching/view";
import { teamModule } from "../src/team/module";
import { guildId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const player: CoachingActor = {
  guildId,
  teamId: "t",
  userId: "a",
  personId: "t-a",
  staff: false,
  admin: false,
  review: false,
  now: Date.UTC(2030, 0, 15, 20) / 1000,
};

function run(check: (sql: SqlStorage) => void) {
  return runInDurableObject(workshop(), (_, { storage: { sql } }) => {
    seedTeam(sql, "t");
    seedTeam(sql, "u");
    sql.exec(`INSERT INTO profiles(discord_id,person_id) VALUES ('a','t-a'),('b','t-b');
      INSERT INTO player_kinds(person_id,team_id,kind,source,updated_by,updated_at)
        VALUES ('t-a','t','goalie','self','a',0);
      INSERT INTO league_roster(provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,position,first_seen,last_seen)
        VALUES ('p','l','s','mine-t','ref-t-a','0','G',1,1),
               ('p','l','s','mine-t','ref-t-b','08','S',1,1),
               ('p','l','s','mine-u','ref-t-a','00','S',1,1)`);
    check(sql);
  });
}

describe("Hone team numbers", () => {
  it("batches one exact team by person and never searches by the fallback number", () =>
    run((sql) => {
      let reads = 0;
      const numberFor = teamNumbers(
        {
          exec(query, ...args) {
            if (query.includes("league_roster")) reads++;
            return sql.exec(query, ...args);
          },
        },
        "t",
      );
      expect(numberFor("t-a", "08")).toBe("0");
      expect(numberFor("t-b", "0")).toBe("08");
      expect(numberFor("t-c", "04")).toBe("04");
      expect(numberFor("t-d", null)).toBe("");
      expect(numberFor("u-a", undefined)).toBe("");
      expect(reads).toBe(1);
      expect(teamNumbers(sql, "u")("t-a", "0")).toBe("00");
      expect(teamNumbers(sql, "u")("t-b", null)).toBe("");
    }));

  it("keeps simultaneous conflicting numbers blank and accepts exact agreement", () =>
    run((sql) => {
      sql.exec(`INSERT INTO team_league_links(team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at)
        VALUES ('t','p','l','tie','mine-t','test',0);
        INSERT INTO league_roster(provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,first_seen,last_seen)
        VALUES ('p','l','tie','mine-t','ref-t-a','00',1,1)`);
      const profile = () =>
        registrationTeams(sql, "t-a", []).find((t) => t.id === "t")?.numeral;
      expect(profile()).toBe("");
      expect(teamNumbers(sql, "t")("t-a", "0")).toBe("");
      expect(honeView(sql, player).practice.self).not.toHaveProperty("number");
      sql.exec(
        "UPDATE league_roster SET roster_number='0' WHERE season_ref='tie'",
      );
      expect(profile()).toBe("0");
      expect(teamNumbers(sql, "t")("t-a", "7")).toBe("0");
      sql.exec(
        "UPDATE league_roster SET roster_number='100' WHERE season_ref='tie'",
      );
      expect(teamNumbers(sql, "t")("t-a", "7")).toBe("0");
    }));

  it("resolves the latest available link before looking for a player on it", () =>
    run((sql) => {
      const read = () => teamNumbers(sql, "t")("t-a", null);
      sql.exec(`INSERT INTO team_league_links(team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at)
        VALUES ('t','p','l','new','mine-t','test',1);
        INSERT INTO league_roster(provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,first_seen,last_seen)
        VALUES ('p','l','new','other','ref-t-a','12',1,1),
               ('other','l','new','mine-t','ref-t-a','13',1,1),
               ('p','other','new','mine-t','ref-t-a','14',1,1),
               ('p','l','new','mine-t','unlinked','15',1,1)`);
      expect(read()).toBe("");
      sql.exec(
        "UPDATE league_roster SET player_ref='ref-t-a' WHERE player_ref='unlinked'",
      );
      expect(read()).toBe("15");
      sql.exec(
        "UPDATE team_league_links SET conflict='changed' WHERE season_ref='new'",
      );
      expect(read()).toBe("0");
      sql.exec(`UPDATE team_league_links SET conflict=NULL WHERE season_ref='new';
        INSERT INTO league_seasons(provider,league_ref,season_ref,discovered_at,removed_at)
        VALUES ('p','l','new',0,2)`);
      expect(read()).toBe("0");
      sql.exec(
        "UPDATE player_league_links SET conflict='changed' WHERE person_id='t-a'",
      );
      expect(read()).toBe("");
      sql.exec("DELETE FROM player_league_links WHERE person_id='t-a'");
      expect(read()).toBe("");
      sql.exec("UPDATE teams SET archived_at=3 WHERE id='t'");
      expect(teamNumbers(sql, "t")("t-b", null)).toBe("");
    }));

  it("uses the profile's team numeral for the roster, a saved plan and a shared skate", () =>
    run((sql) => {
      expect(registrationTeams(sql, "t-a", [])).toMatchObject([
        { id: "t", numeral: "0" },
        { id: "u", numeral: "00" },
      ]);
      const a = { ...player, priorities: [] };
      const group = applyPractice(sql, a, 0, {
        op: "build",
        setup: {
          people: 2,
          goalie: false,
          minutes: 30,
          small: false,
          basics: false,
        },
        participants: ["t-a", "t-b"],
      });
      expect(group.self).toMatchObject({ id: "t-a", number: "0" });
      expect(group.roster.map((p) => p.number)).toEqual(["0", "08", "7", "7"]);
      expect(group.plan?.participants).toEqual(group.roster.slice(0, 2));
      expect(practiceState(sql, { ...a, teamId: "u" }).self?.number).toBe("00");
      applyPractice(sql, a, 1, { op: "share" });
      const b = { ...a, userId: "b", personId: "t-b" };
      sql.exec(
        "UPDATE league_roster SET roster_number='21' WHERE league_team_ref='mine-t' AND player_ref='ref-t-a'",
      );
      expect(practiceState(sql, b).shared[0]?.participants[0]?.number).toBe(
        "21",
      );
      sql.exec(
        "UPDATE league_roster SET removed_at=2 WHERE league_team_ref='mine-t' AND player_ref='ref-t-a'",
      );
      expect(practiceState(sql, a).plan?.participants[0]?.number).toBe("7");
      expect(
        sql.exec("SELECT number FROM people WHERE id='t-a'").one().number,
      ).toBe("7");
    }));

  it("shows a goalie skating at center in both published units without granting film", () =>
    run((sql) => {
      seedGame(sql, "t", "last", 1, {});
      seedGame(sql, "t", "next", -1, {});
      sql.exec(`UPDATE games SET kind='scrimmage';
        UPDATE games SET status='scheduled' WHERE id='next';
        INSERT INTO availability(game_id,person_id,status,source,set_by,set_at,first_set_at)
        VALUES ('next','t-a','in','web','a',1,1),('next','t-b','in','web','b',1,1);
        INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,0)`);
      let reads = 0;
      const data = honeView(
        {
          exec(query, ...args) {
            if (query.includes("roster_number")) reads++;
            return sql.exec(query, ...args);
          },
        },
        player,
      );
      expect(reads).toBe(1);
      expect(data.practice.self?.number).toBe("0");
      for (const game of [data.next, data.last]) {
        expect(game?.role).toBe("skater");
        expect(game?.unit).toEqual([
          {
            name: "Player t-b",
            number: "08",
            position: "Left wing",
            self: false,
          },
          { name: "Player t-a", number: "0", position: "Center", self: true },
        ]);
      }
      expect(data.plus).toBe(false);
      expect(data.evidence).toBeUndefined();
      expect(data.scrimmages).toBeUndefined();
      expect(data.replays).toBeUndefined();
    }));

  it.each(["08", "0"])(
    "resolves a personal scrimmage only for distinct team jerseys with a teammate wearing #%s",
    (other) =>
      run((sql) => {
        sql.exec(
          "UPDATE league_roster SET roster_number=? WHERE player_ref='ref-t-b'",
          other,
        );
        sql.exec(
          "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
        );
        const report = scrimmageFixture("2030-01-06");
        sql.exec(
          "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
          report.date,
          JSON.stringify(report),
        );
        const data = honeView(sql, player);
        expect(data.practice.roster.slice(0, 2).map((p) => p.number)).toEqual([
          "0",
          other,
        ]);
        expect(data.scrimmages?.sessions).toHaveLength(1);
        expect(data.scrimmages?.sessions[0]?.myNumber).toBe(
          other === "0" ? undefined : 0,
        );
        expect(data.scrimmages?.roster).toBeUndefined();
        expect(data.reviews).toHaveLength(other === "0" ? 0 : 1);
        expect(
          sql.exec("SELECT * FROM hone_scrimmage_links").toArray(),
        ).toEqual([]);
        sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
        expect(honeView(sql, player).scrimmages).toBeUndefined();
      }),
  );
});
