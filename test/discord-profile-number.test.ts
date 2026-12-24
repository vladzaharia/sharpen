import { describe, expect, it } from "vitest";
import { type Bench, stored } from "./scenes/bench";
import { CHANNELS, club, TEAM } from "./scenes/club";

const NOON = "2026-12-18T12:00";

const run = (act: (bench: Bench) => Promise<void>) =>
  stored(club(NOON), act).build();

const last = (bench: Bench) => JSON.stringify(bench.out.at(-1)?.message);

/** The registration form as Discord would send it, with this number. */
async function register(
  bench: Bench,
  number: string,
  team?: string,
  then = "",
  typed?: string,
) {
  bench.out.push({
    id: "form",
    channel: CHANNELS["ice-owls"],
    reader: "Moreau",
    time: 0,
    files: {},
    form: {
      custom_id: `profile:register${then}`,
      title: "Profile",
      components: [
        ["name", "Moreau"],
        ["number", number],
        ...(team ? [["team", team]] : []),
        ...(typed ? [["team_override", typed]] : []),
      ].map(([custom_id = "", value = ""]) => ({
        type: 18,
        component:
          custom_id === "team"
            ? { type: 3, custom_id, options: [{ value, default: true }] }
            : { type: 4, custom_id, value },
      })),
    },
  });
  await bench.submit();
  return last(bench);
}
const pick = async (bench: Bench, number: string) => {
  await bench.press("profile:number", "Moreau", [number]);
  return last(bench);
};
const numberOf = (bench: Bench) =>
  bench.inServer(
    (_, sql) =>
      sql
        .exec<{ number: string }>(
          "SELECT number FROM people WHERE id = 'Moreau'",
        )
        .one().number,
  );

describe("a jersey number chosen in Discord", () => {
  it("asks about a teammate's number also from someone who has none yet", async () => {
    await run(async (b) => {
      await b.inServer((_, sql) =>
        sql.exec("UPDATE people SET number = '' WHERE id = 'Moreau'"),
      );
      const reply = await register(b, "00");
      expect(reply).toContain("Number 00 is Germaine's");
      expect(reply).not.toContain("You still wear");
      expect(await numberOf(b)).toBe("");
      expect(await pick(b, "1")).toContain("Number 1 is yours");
      expect(await numberOf(b)).toBe("1");
    });
  });

  it("keeps the way back to a reservation when the number is taken", async () => {
    await run(async (b) => {
      const reply = await register(b, "00", undefined, ":reserve:late-ice");
      expect(reply).toContain("profile:number:reserve:late-ice");
      expect(await pick(b, "1")).toContain("sharpen:reserve:late-ice");
    });
  });

  it("asks nobody on the listed team when another team is typed", async () => {
    await run(async (b) => {
      await b.inServer((_, sql) => {
        // The team's role is one Moreau does not hold.
        sql.exec("UPDATE team_roles SET role_id = '555000000000000001'");
        sql.exec(
          `UPDATE profiles SET roles = '["555000000000000001"]' WHERE person_id = 'Germaine'`,
        );
        sql.exec("UPDATE people SET team_id = NULL WHERE id = 'Moreau'");
      });
      expect(await register(b, "00", TEAM)).toContain("Number 00 is");
      await register(b, "00", TEAM, "", "nighthawks");
      expect(await numberOf(b)).toBe("00");
    });
  });
});

/** The league has this person on a team's roster, wearing this number. */
async function rostered(
  bench: Bench,
  person: string,
  number: string,
  team: string = TEAM,
) {
  const ref = team === TEAM ? "920001" : "920002";
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name, label_color) VALUES ('hawks', 'Hawks', '#c9a66b')",
    );
    sql.exec(
      "INSERT OR IGNORE INTO league_seasons (provider, league_ref, season_ref, name, discovered_at, started_at) VALUES ('khl', '990001', '1', 'Fall 2026', 1, 1)",
    );
    sql.exec(
      "INSERT OR IGNORE INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '990001', '1', ?, 'test', 1)",
      team,
      ref,
    );
    sql.exec(
      "INSERT OR IGNORE INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', '990001', ?, ?, 1)",
      person,
      person,
    );
    sql.exec(
      "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', '990001', '1', ?, ?, ?, 1, 1)",
      ref,
      person,
      number,
    );
    sql.exec(
      "INSERT OR IGNORE INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '990001', ?, 'test', 1)",
      person,
      person,
    );
  });
}

describe("a number the league decides", () => {
  it("says the league's number stands when an old list is picked from", () =>
    run(async (b) => {
      await register(b, "00"); // Germaine's: the list of free numbers
      await rostered(b, "Moreau", "18");
      const answer = await pick(b, "1");
      expect(answer).toContain("The league's number stands: 18");
      expect(answer).not.toContain("Number 1 is yours");
      expect(await numberOf(b)).toBe("18");
    }));

  it("says each team's number when two teams differ", () =>
    run(async (b) => {
      await register(b, "00");
      await rostered(b, "Moreau", "18");
      await rostered(b, "Moreau", "12", "hawks");
      for (const answer of [await pick(b, "1"), await register(b, "1")]) {
        expect(answer).toContain("The league has you at Hawks 12, Ice Owls 18");
        expect(answer).not.toMatch(/Number \d* is yours/);
      }
    }));
});

describe("a teammate's league number", () => {
  it("is taken, and is not offered as free", () =>
    run(async (b) => {
      await rostered(b, "Germaine", "30");
      const answer = await register(b, "30");
      expect(answer).toContain("Number 30 is Germaine's");
      expect(answer).not.toContain('"value":"30"');
      expect(await numberOf(b)).toBe("18");
    }));
});

describe("whose number it is", () => {
  it("is not said to somebody who is not on that team", () =>
    run(async (b) => {
      await rostered(b, "Germaine", "30");
      await b.inServer((_, sql) => {
        sql.exec("DELETE FROM team_roles");
        sql.exec("UPDATE people SET team_id = ? WHERE id = 'Moreau'", TEAM);
      });
      for (const answer of [
        await register(b, "30", TEAM),
        await pick(b, "30"),
      ]) {
        expect(answer).toContain("Number 30 is taken");
        expect(answer).not.toContain("Germaine");
      }
    }));
});
