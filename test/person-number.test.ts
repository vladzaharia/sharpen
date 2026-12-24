import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { jerseyEmoji } from "../src/emojis";
import { ownPlayerIdentity } from "../src/player/registration";
import type { Profiles } from "../src/profiles";
import { markPerson } from "../src/team/card";
import { gameRoster } from "../src/team/gameday-home";
import { teamModule } from "../src/team/module";
import { teamPage } from "../src/team/page";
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
