import { env, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accountIdentity } from "../src/apps";
import type { Core } from "../src/core/module";
import { jerseyEmoji } from "../src/emojis";
import { numbersOf, storedNumber } from "../src/people/facts";
import { ownPlayerIdentity } from "../src/player/registration";
import type { Profiles } from "../src/profiles";
import { markPerson } from "../src/team/card";
import { gameRoster } from "../src/team/gameday-home";
import { teamModule } from "../src/team/module";
import { teamPage } from "../src/team/page";
import { faceOf } from "../src/team/ticket/night";
import { people, playerName, whoIsIn } from "../src/team/whos-in";
import { workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

// A fixed instant (2030-01-01 12:00 UTC), so nothing here reads the clock.
const NOW = 1_893_499_200;
const ROLES = { captainRoleId: "", alternateRoleId: "" };
const TEAM_ROLE = { tA: "200000000000000001", tB: "200000000000000002" };
const NUMBERS = ["00", "07", "0", "4", "7", "8", "9", "12", "85"];
const account = (n: number) => `30000000000000000${n}`;

type Who = {
  id: string;
  own: string;
  /** The league's number on each team's current roster. */
  league?: Partial<Record<"tA" | "tB", string>>;
  roles?: ("tA" | "tB")[];
  /** Added to team A by hand, with no account. */
  hand?: true;
};
const PEOPLE: Who[] = [
  { id: "typed", own: "8", league: { tA: "85" }, roles: ["tA"] },
  { id: "linked", own: "", league: { tA: "12" }, roles: ["tA"] },
  { id: "two", own: "4", league: { tA: "8", tB: "85" }, roles: ["tA", "tB"] },
  { id: "blank", own: "", league: { tA: "9" }, roles: ["tA", "tB"] },
  { id: "seven", own: "07", roles: ["tA"] },
  { id: "mate", own: "", league: { tA: "85" }, roles: ["tA"] },
  { id: "hand", own: "00", hand: true },
];

function seed(sql: SqlStorage) {
  for (const [team, name] of [
    ["tA", "Alpha"],
    ["tB", "Bravo"],
  ] as const) {
    sql.exec("INSERT INTO teams (id, name) VALUES (?, ?)", team, name);
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
      team,
      TEAM_ROLE[team],
    );
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', 'L', 'S', ?, 'test', 0)",
      team,
      team,
    );
  }
  // Bravo plays first, so it is the team of the next game.
  sql.exec(
    `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
     VALUES ('game', 'tB', ?, ?, 'America/Los_Angeles', '2030-01-02', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
    NOW + 86400,
    NOW + 90000,
  );
  PEOPLE.forEach((who, at) => {
    sql.exec(
      "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
      who.id,
      who.id,
      who.own,
    );
    if (who.hand)
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('tA', ?, 'test', 0)",
        who.id,
      );
    else {
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        account(at),
        who.id,
        JSON.stringify((who.roles ?? []).map((team) => TEAM_ROLE[team])),
      );
      sql.exec(
        "INSERT INTO reservations (session_id, slot, user_id, hollow_id) VALUES ('session', ?, ?, 'h')",
        at,
        account(at),
      );
    }
    for (const [team, number] of Object.entries(who.league ?? {})) {
      const ref = `${who.id}-${team}`;
      // One link for each league: the second team stands in a second league.
      const league = team === "tA" ? "L" : "M";
      sql.exec(
        "UPDATE team_league_links SET league_ref = ? WHERE team_id = ?",
        league,
        team,
      );
      sql.exec(
        "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', ?, 'S', ?, ?, ?, 0, 0)",
        league,
        team,
        ref,
        number,
      );
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', ?, ?, 'test', 0)",
        who.id,
        league,
        ref,
      );
    }
  });
}

/** The number each surface shows for each person; "" where it shows none. */
async function shown() {
  return runInDurableObject(workshop(), async (instance, state) => {
    const sql = state.storage.sql;
    seed(sql);
    const core = { storage: state.storage } as Core;
    const card = markPerson(core, "tA");
    const bookings = (
      instance as unknown as {
        bookings(id: string): { user_id: string; player_number?: string }[];
      }
    ).bookings("session");
    const rally = gameRoster(sql, ROLES, "game", "tA");
    const stride = teamPage(
      sql,
      { manager: true } as Parameters<typeof teamPage>[1],
      ROLES,
      { id: "manager" } as Parameters<typeof teamPage>[3],
      "tA",
    );
    return Object.fromEntries(
      PEOPLE.map((who, at) => {
        const line = card(who.id);
        return [
          who.id,
          {
            home: who.hand
              ? undefined
              : (ownPlayerIdentity(
                  sql,
                  {
                    id: account(at),
                    name: who.id,
                    roles: (who.roles ?? []).map((team) => TEAM_ROLE[team]),
                  },
                  true,
                  NOW,
                )?.number ?? ""),
            ticket: who.hand
              ? undefined
              : (bookings.find((row) => row.user_id === account(at))
                  ?.player_number ?? ""),
            discord:
              NUMBERS.find((n) => line.startsWith(`${jerseyEmoji(n)} `)) ?? "",
            rally: rally.find((row) => row.personId === who.id)?.number,
            stride: stride?.members.find((row) => row.personId === who.id)
              ?.number,
          },
        ];
      }),
    );
  });
}

describe("A person's number", () => {
  it("is the same on every surface", async () => {
    const row = (home: string | undefined, rest: string, ticket = rest) => ({
      home,
      ticket: home === undefined ? undefined : ticket,
      discord: rest,
      rally: rest,
      stride: rest,
    });
    // Each team's own surfaces say that team's number; Home and a ticket, the next game's.
    expect(await shown()).toEqual({
      typed: row("85", "85"),
      linked: row("12", "12"),
      two: row("85", "8", "85"),
      blank: row("9", "9"),
      seven: row("07", "07"),
      mate: row("85", "85"),
      hand: row(undefined, "00"),
    });
  });
});

describe("Registration", () => {
  it("never saves an empty number, and saves 07 as 7", async () => {
    const saved = await runInDurableObject(
      workshop(),
      async (instance, state) => {
        const sql = state.storage.sql;
        sql.exec(
          "INSERT INTO people (id, name, number) VALUES ('new', 'New', '')",
        );
        sql.exec(
          "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'new', '[]')",
          account(9),
        );
        sql.exec(
          "INSERT INTO members (id, name) VALUES (?, 'New')",
          account(9),
        );
        const { profiles } = instance as unknown as { profiles: Profiles };
        const number = () =>
          sql
            .exec<{ number: string }>(
              "SELECT number FROM people WHERE id = 'new'",
            )
            .one().number;
        profiles.register(account(9), { name: "New", team: "X", number: "07" });
        const typed = number();
        // Two teams that disagree give no one number to save.
        profiles.register(account(9), { name: "New" }, [
          { id: "tA", name: "Alpha", numeral: "8" },
          { id: "tB", name: "Bravo", numeral: "85" },
        ] as Parameters<Profiles["register"]>[2]);
        return [typed, number()];
      },
    );
    expect(saved).toEqual(["7", "7"]);
  });
});

/** Every other reader of section 9, one row for each case. */
describe("Every reader of a number", () => {
  const own = (name: string) =>
    runInDurableObject(
      env.WORKSHOPS.getByName(name),
      async (instance, state) => {
        const sql = state.storage.sql;
        seed(sql);
        return read(instance, state, sql);
      },
    );
  let read: (
    instance: unknown,
    state: DurableObjectState,
    sql: SqlStorage,
  ) => unknown;
  const each = <T>(name: string, fn: typeof read) => {
    read = fn;
    return own(name) as Promise<T>;
  };
  const actor = (at: number) => ({
    id: account(at),
    name: "Skater",
    roles: (PEOPLE[at]?.roles ?? []).map((team) => TEAM_ROLE[team]),
    permissions: "0",
  });

  it("shows the worn number on the profile card and the staff's list", async () => {
    const got = await each("card", async (instance, state) => {
      const stub = instance as {
        profile(
          who: ReturnType<typeof actor>,
        ): Promise<{ person: { number: string } }>;
        profiles: Profiles;
      };
      // The staff's list holds those who have an account row.
      state.storage.sql.exec(
        "INSERT INTO members (id, name) VALUES (?, 'linked')",
        account(1),
      );
      const card = async (at: number) =>
        (await stub.profile(actor(at))).person.number;
      const listed = stub.profiles.list().profiles;
      return [
        await card(0),
        await card(2),
        listed.find((row) => row.person.id === "linked")?.person.number,
        stub.profiles.list("", 0, "identity", false, "85").total > 0,
      ];
    });
    expect(got).toEqual(["85", "85", "12", true]);
  });

  it("says the team's own number in Who's in and on the goalie's ticket", async () => {
    const got = await each("night", (_instance, state, sql) => {
      sql.exec("UPDATE games SET team_id = 'tA' WHERE id = 'game'");
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES ('game', 'two', 'in', 'web', 'test', 0, 0)",
      );
      sql.exec(
        "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at) VALUES ('ask', 'game', 'goalie', 'all', 'filled', 'test', 0)",
      );
      sql.exec(
        "INSERT INTO sub_ask_people (ask_id, person_id, seq, state) VALUES ('ask', 'two', 1, 'accepted')",
      );
      const game = sql.exec("SELECT * FROM games WHERE id = 'game'").one();
      const face = faceOf(
        { storage: state.storage } as Core,
        game as unknown as Parameters<typeof faceOf>[1],
        "filled",
        "Filled",
        "",
      );
      const inList = JSON.stringify(whoIsIn(sql, "game", "two"));
      return [
        (face?.data as { number?: string } | undefined)?.number,
        /"numeral":"(\d+)"/.exec(inList)?.[1],
      ];
    });
    expect(got).toEqual(["8", "8"]);
  });

  it("counts a teammate's number as taken by the number they wear", async () => {
    const got = await each("taken", (instance) => {
      const { profiles } = instance as { profiles: Profiles };
      const taken = profiles.numbersTaken("seven", ["tA"], () =>
        PEOPLE.map((who) => who.id),
      );
      return [taken.has("85"), taken.has("8"), taken.has("4"), taken.has("0")];
    });
    // "two" wears 8 on this team, not the 4 they typed; "00" answers to 0.
    expect(got).toEqual([true, true, false, true]);
  });

  it("compares 07 as 7 and keeps 00", async () => {
    expect(["007", "07", "00", "0"].map(storedNumber)).toEqual([
      "7",
      "7",
      "00",
      "0",
    ]);
    const server = (number: string) =>
      ({ identity: { name: "A", number } }) as Parameters<
        typeof accountIdentity
      >[0][number];
    expect(accountIdentity([server("7"), server("07")])?.number).toBe("7");
  });

  it("touches no team table when Team is off, and asks a fixed number of statements", async () => {
    const got = await each("counted", (_instance, _state, sql) => {
      const seen: string[] = [];
      const counted = {
        exec: (query: string, ...values: unknown[]) => {
          seen.push(query);
          return sql.exec(query, ...values);
        },
      } as unknown as SqlStorage;
      const count = (ids: string[], teamOn = true) => {
        seen.length = 0;
        const numbers = numbersOf(counted, ids, undefined, {
          teamOn,
          now: NOW,
        });
        return { numbers, statements: seen.length, seen: seen.join(" ") };
      };
      const off = count(["two", "mate"], false);
      const one = count(["two"]);
      // A second person whose teams disagree reads nothing more.
      sql.exec("UPDATE people SET number = '3' WHERE id = 'blank'");
      const both = count(["two", "blank", "mate"]);
      return [
        both.numbers.get("mate"),
        /\b(teams|team_\w+|league_\w+|games)\b/.test(off.seen),
        both.statements - one.statements,
      ];
    });
    expect(got).toEqual(["85", false, 0]);
  });
});

describe("A person's name", () => {
  it("is what they typed, else the league's, else Discord's, else Player", async () => {
    const got = await runInDurableObject(
      env.WORKSHOPS.getByName("names"),
      (_instance, state) => {
        const sql = state.storage.sql;
        seed(sql);
        sql.exec(
          "INSERT INTO members (id, name) VALUES (?, 'discord typed'), (?, 'discord linked')",
          account(0),
          account(1),
        );
        sql.exec(
          "UPDATE people SET name = '' WHERE id IN ('linked', 'blank', 'mate')",
        );
        sql.exec(
          "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', 'L', 'mate-tA', 'Lee Laguna', 0)",
        );
        const all = people(sql);
        return ["typed", "linked", "blank", "mate"].map((id) => [
          all.get(id)?.name,
          playerName(sql, id),
        ]);
      },
    );
    expect(got).toEqual(
      ["typed", "discord linked", "Player", "Lee Laguna"].map((name) => [
        name,
        name,
      ]),
    );
  });
});
