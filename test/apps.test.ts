import { runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { type AppContext, type AppGrant, appGrants } from "../src/core/apps";
import { confirm } from "../src/core/links";
import { runMigrations } from "../src/core/migrations";
import { officeAttention } from "../src/core/office";
import { publicUrl } from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";
import { ownPlayerIdentity } from "../src/player/registration";
import { Profiles } from "../src/profiles";
import { signServer } from "../src/server-link";
import type { Actor, Settings } from "../src/settings";
import { addGame } from "../src/team/games";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { replyAsk } from "../src/team/sub-asks";
import { localInstant } from "../src/team/timing";
import { gameTime } from "../web/brand/clock";
import { admin, guildId, namespace, userId, workshop } from "./helpers";
import { signedIn } from "./session";

const secret = "test-session-secret-at-least-32-characters";
const settings = {
  captainRoleId: "cap",
  alternateRoleId: "alt",
  timeZone: "America/Los_Angeles",
} as Settings;
const ids = (result: { apps: { id: string }[] }) =>
  result.apps.map((app) => app.id);
const gameDay = (result: { apps: { id: string; grant: AppGrant }[] }) =>
  result.apps.find((app) => app.id === "gameday");
const member = (roles: string[], id = "100000000000000050"): Actor => ({
  id,
  name: "Member",
  roles,
  permissions: "0",
});
let sequence = 0;
type GameFixture = [string, string, string, string, "postponed"?];
type Seeded = {
  sql: SqlStorage;
  profiles: Profiles;
  blue: string;
  purple: string;
};

/** A bare server with Blue (role b) and an archived-free team list, for rank grants. */
function grants(
  actor: Actor,
  {
    modules = ["team"],
    sharpener = false,
    manager = false,
    games = [] as GameFixture[],
    playsFor = false,
    sub = "none" as "none" | "asked" | "accepted",
    brief = false,
    seed = (_: Seeded) => {},
  } = {},
) {
  return runInDurableObject(
    namespace().getByName(`apps-${sequence++}`),
    async (_, state) => {
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const sql = state.storage.sql;
      const now = 1_900_000_000;
      const profiles = new Profiles(sql);
      const blue = profiles.saveTeam({ name: "Blue Team" });
      const purple = profiles.saveTeam({ name: "Purple Team" });
      confirm(sql, "team-role", blue, "b", "admin");
      confirm(sql, "team-role", purple, "p", "admin");
      profiles.ensure(actor);
      if (playsFor)
        sql.exec(
          "INSERT INTO team_players (team_id, person_id, added_by, added_at) SELECT ?, person_id, ?, 0 FROM profiles WHERE discord_id = ?",
          blue,
          actor.id,
          actor.id,
        );
      for (const [team, date, time, opponent, status] of games) {
        const game = addGame(
          sql,
          { access: { manager: true }, rank: () => null, actorId: actor.id },
          settings.timeZone,
          now,
          {
            teamId: team === "blue" ? blue : purple,
            date,
            time,
            opponent,
          },
        );
        if (status)
          sql.exec("UPDATE games SET status = ? WHERE id = ?", status, game.id);
        // Answered, so Rally says the game rather than who has not replied.
        sql.exec(
          "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) SELECT ?, person_id, 'in', 'web', person_id, 0, 0 FROM profiles WHERE discord_id = ?",
          game.id,
          actor.id,
        );
        if (sub !== "none") {
          const person = profiles.read(actor.id).person.id;
          sql.exec(
            "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at) VALUES ('ask', ?, 'skater', 'all', 'asking', 'cap', ?)",
            game.id,
            now - 2,
          );
          sql.exec(
            "INSERT INTO sub_ask_people (ask_id, person_id, seq, state, asked_at, until) VALUES ('ask', ?, 1, 'asked', ?, ?)",
            person,
            now - 2,
            now + 3600,
          );
          if (sub === "accepted") {
            const reply = replyAsk(sql, "ask", person, "accept", now - 1, {
              timeZone: settings.timeZone,
              team: { quietStart: "22:00", quietEnd: "08:00" },
            });
            expect(reply.state).toBe("subbing");
          }
        }
      }
      seed({ sql, profiles, blue, purple });
      return appGrants({
        brief,
        sql,
        settings,
        actor,
        access: {
          manager,
          sharpener,
          tier: manager ? "manager" : sharpener ? "sharpener" : "member",
        },
        modules: new Set(modules),
        now,
      } as unknown as AppContext);
    },
  );
}

describe("app grants", () => {
  it("gives Game day to a Captain or Alternate with the team module on, listing their teams", async () => {
    const result = await grants(member(["b", "p", "cap"]));
    expect(ids(result)).toEqual(["player", "gameday"]);
    // A Captain or Alternate is offered Game day, never the Dashboard.
    expect(gameDay(result)?.grant.teams?.map((team) => team.name)).toEqual([
      "Blue Team",
      "Purple Team",
    ]);
    expect(gameDay(result)?.grant.context).toBe("Blue Team · Purple Team");
    const alternate = await grants(member(["p", "alt"]));
    expect(gameDay(alternate)?.grant.teams?.map((team) => team.name)).toEqual([
      "Purple Team",
    ]);
  });

  it("shows the next game of the person's teams, and whether one is on today", async () => {
    const tonight = await grants(member(["b", "p", "cap"]), {
      games: [["blue", "2030-03-17", "22:15", "Wolves"]],
    });
    expect(gameDay(tonight)?.grant).toMatchObject({
      context: "Blue Team vs Wolves · Tonight 10:15 PM",
      today: true,
    });
    const later = await grants(member(["b", "cap"]), {
      games: [["blue", "2030-03-19", "19:00", "Wolves"]],
    });
    expect(gameDay(later)?.grant).toMatchObject({
      context: "Blue Team vs Wolves · Tue, Mar 19 7:00 PM",
      today: false,
    });
    const two = await grants(member(["b", "p", "cap"]), {
      games: [
        ["blue", "2030-03-17", "22:15", "Wolves"],
        ["purple", "2030-03-17", "21:00", "Owls"],
      ],
    });
    expect(gameDay(two)?.grant).toMatchObject({
      context: "Purple Team · Blue Team · 2 games today",
      today: true,
    });
  });

  it.each([
    ["2030-03-17", "17:30", "Today", "5:30"],
    ["2030-03-17", "18:00", "Tonight", "6:00"],
    ["2030-03-18", "17:30", "Tomorrow", "5:30"],
  ])(
    "agrees with the app clock on %s at %s in the server zone",
    async (date, time, label, hour) => {
      const result = await grants(member(["b", "cap"]), {
        games: [["blue", date, time, "Wolves"]],
      });
      expect(ids(result)).toEqual(["player", "gameday"]);
      const current = gameTime({
        startsAt: localInstant(date, time, settings.timeZone),
        now: 1_900_000_000,
        timeZone: settings.timeZone,
      });
      expect(current.label).toBe(label);
      expect(current.time).toBe(`${hour}\u00a0PM`);
      for (const { grant } of result.apps)
        expect(grant).toMatchObject({
          context: `Blue Team vs Wolves · ${label} ${hour} PM`,
          today: date === "2030-03-17",
        });
    },
  );

  it("skips postponed games for the next puck drop and today's count", async () => {
    const postponed: GameFixture = [
      "blue",
      "2030-03-17",
      "17:30",
      "Wolves",
      "postponed",
    ];
    const actor = member(["b", "cap"]);
    const off = await grants(actor, { games: [postponed] });
    expect(ids(off)).toEqual(["player", "gameday"]);
    for (const { grant } of off.apps)
      expect(grant).toMatchObject({ context: "Blue Team", today: false });
    const next = await grants(actor, {
      games: [postponed, ["blue", "2030-03-17", "20:00", "Owls"]],
    });
    expect(ids(next)).toEqual(["player", "gameday"]);
    for (const { grant } of next.apps)
      expect(grant).toMatchObject({
        context: "Blue Team vs Owls · Tonight 8:00 PM",
        today: true,
      });
  });

  it.each(["none", "asked", "accepted"] as const)(
    "keeps Stride available without assuming there are no games when the sub invitation is %s",
    async (sub) => {
      const result = await grants(member([]), {
        sub,
        games: [["blue", "2030-03-17", "17:30", "Wolves"]],
      });
      expect(result.apps).toEqual([
        { id: "player", grant: { context: "", today: false } },
      ]);
    },
  );

  it("shows a team's number before the typed one, and the next game's where teams differ", async () => {
    await runInDurableObject(workshop(), (_, state) => {
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const sql = state.storage.sql;
      const profiles = new Profiles(sql);
      const actor = member([]);
      profiles.ensure(actor);
      profiles.register(actor.id, { name: "Sam", number: "00", team: "Blue" });
      const person = profiles.read(actor.id).person.id;
      const team = profiles.saveTeam({ name: "Owls" });
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'fixture', 'l', 's', 't', 'admin', 1)",
        team,
      );
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'fixture', 'l', 'p', 'admin', 1)",
        person,
      );
      sql.exec(
        "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('fixture', 'l', 's', 't', 'p', '7', 1, 1)",
      );
      const identity = () => ownPlayerIdentity(sql, actor, true);
      expect(ownPlayerIdentity(sql, actor, false)).toEqual({
        name: "Sam",
        number: "00",
      });
      expect(identity()).toEqual({ name: "Sam", number: "7" });
      const other = profiles.saveTeam({ name: "Wolves" });
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, 'admin', 1)",
        other,
        person,
      );
      // Two teams, two numbers: nothing is scheduled, then the second plays next.
      expect(identity()).toEqual({ name: "Sam", number: "7" });
      const soon = Math.floor(Date.now() / 1000) + 3600;
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
         VALUES ('g', ?, ?, ?, 'America/Los_Angeles', '2030-03-17', '19:00', 'Owls', 'manual', 'scheduled', 0, 0)`,
        other,
        soon,
        soon + 3600,
      );
      expect(identity()).toEqual({ name: "Sam", number: "00" });
      sql.exec("UPDATE league_roster SET removed_at=2 WHERE player_ref='p'");
      expect(identity()).toEqual({ name: "Sam", number: "00" });
    });
  });

  it("brings the number of someone who has not registered yet, marked as such", async () => {
    await runInDurableObject(workshop(), (_, state) => {
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const profiles = new Profiles(state.storage.sql);
      const actor = member([]);
      const identity = () => ownPlayerIdentity(state.storage.sql, actor, true);
      profiles.ensure(actor);
      const person = profiles.read(actor.id).person.id;
      state.storage.sql.exec(
        "UPDATE people SET name='Sam', number='19' WHERE id=?",
        person,
      );
      expect(identity()).toEqual({
        name: "Sam",
        number: "19",
        unregistered: true,
      });
      profiles.register(actor.id, { name: "Sam", number: "19", team: "Blue" });
      expect(identity()).toEqual({ name: "Sam", number: "19" });
    });
  });

  it("gives Player App to every member, with their next game, and Game day to nobody who is only a player or an administrator without a rank", async () => {
    const skater = await grants(member(["b"]));
    expect(ids(skater)).toEqual(["player"]);
    expect(skater.apps[0]?.grant).toEqual({
      context: "Blue Team",
      today: false,
    });
    const administrator = {
      ...member([], "100000000000000051"),
      permissions: "8",
    };
    expect(ids(await grants(administrator))).toEqual(["player"]);
  });

  it("hides Game day while the team module is off, and keeps Player App", async () => {
    expect(ids(await grants(member(["b", "cap"]), { modules: [] }))).toEqual([
      "player",
    ]);
  });

  it("gives Player App to a member with a team, with their next game", async () => {
    const result = await grants(member([]), {
      playsFor: true,
      games: [["blue", "2030-03-19", "19:00", "Wolves"]],
    });
    expect(result.apps[0]).toMatchObject({
      id: "player",
      grant: {
        context: "Blue Team vs Wolves · Tue, Mar 19 7:00 PM",
        today: false,
      },
    });
  });

  it("gives Sharpening to a sharpener, labelled Walk-in with no session today", async () => {
    const result = await grants(member([]), {
      sharpener: true,
      modules: ["sharpening"],
    });
    expect(ids(result)).toEqual(["player", "sharpening", "dashboard"]);
    expect(result.apps).toContainEqual({
      id: "sharpening",
      grant: { context: "Walk-in", today: false },
    });
    expect(result.apps).toContainEqual({
      id: "dashboard",
      grant: { context: "Sharpener", today: false },
    });
  });

  it("shares the member's active team context across both staff apps", async () => {
    for (const roles of [[], ["b"], ["b", "p"]]) {
      const result = await grants(member(roles), {
        sharpener: true,
        modules: ["team", "sharpening"],
      });
      const expected = ["Blue Team", "Purple Team"].slice(0, roles.length);
      for (const id of ["dashboard", "sharpening"]) {
        const teams =
          result.apps.find((app) => app.id === id)?.grant.teams ?? [];
        expect(teams.map((team) => team.name)).toEqual(expected);
      }
    }
  });

  it("uses active server teams for managers without a personal roster", async () => {
    const result = await grants(member([]), { manager: true });
    expect(
      result.apps
        .find((app) => app.id === "dashboard")
        ?.grant.teams?.map((team) => team.name),
    ).toEqual(["Blue Team", "Purple Team"]);
  });

  it("gives no Sharpening app while the module is off", async () => {
    const result = await grants(member([]), { sharpener: true, modules: [] });
    expect(ids(result)).toEqual(["player", "dashboard"]);
  });
});

/** The line one app says for this person. */
const line = (
  result: { apps: { id: string; grant: AppGrant }[] },
  id: string,
) => result.apps.find((app) => app.id === id)?.grant.context;

/** A session at 6 PM on the day of the fixtures' clock, with one pair booked by the actor. */
const booking =
  (actor: Actor) =>
  ({ sql }: Seeded) => {
    sql.exec(
      "INSERT INTO sessions (id, config) VALUES ('s', ?)",
      JSON.stringify({
        startsAt: localInstant("2030-03-17", "18:00", settings.timeZone),
      }),
    );
    sql.exec(
      "INSERT INTO reservations (session_id, slot, user_id, hollow_id) VALUES ('s', 0, ?, 'h')",
      actor.id,
    );
  };

describe("app lines", () => {
  const skater = member(["b"]);
  const sharpening = (games: GameFixture[], extra = {}) =>
    grants(skater, {
      modules: ["team", "sharpening"],
      sharpener: true,
      playsFor: true,
      games,
      seed: booking(skater),
      ...extra,
    }).then((result) => line(result, "sharpening"));

  it("names only a game of the booked players' teams on the session's day", async () => {
    expect(
      await sharpening([
        ["purple", "2030-03-17", "19:00", "Sharks"],
        ["blue", "2030-03-17", "20:00", "Wolves"],
      ]),
    ).toBe("1 pair before Wolves");
    const otherwise = await sharpening([]);
    expect(otherwise).toMatch(/^Session /);
    expect(
      await sharpening([
        ["purple", "2030-03-17", "19:00", "Sharks"],
        ["blue", "2030-03-18", "19:00", "Wolves"],
      ]),
    ).toBe(otherwise);
  });

  it("names a practice by the team, never by an empty opponent", async () => {
    const seed = booking(skater);
    expect(
      await sharpening([["blue", "2030-03-17", "20:00", "Wolves"]], {
        seed: (seeded: Seeded) => {
          seed(seeded);
          seeded.sql.exec("UPDATE games SET opponent = '', kind = 'practice'");
        },
      }),
    ).toBe("1 pair before Blue Team practice");
  });

  it("asks for replies only once the card is open, naming the team of a person who leads several", async () => {
    const silent = ({ profiles }: Seeded) =>
      profiles.ensure(member(["b"], "100000000000000051"));
    const rally = async (
      roles: string[],
      date: string,
      extra: { brief?: boolean } = {},
    ) =>
      line(
        await grants(member(roles), {
          games: [["blue", date, "20:00", "Wolves"]],
          seed: silent,
          ...extra,
        }),
        "gameday",
      );
    expect(await rally(["b", "cap"], "2030-03-19")).toBe(
      "Member has not replied",
    );
    expect(await rally(["b", "p", "cap"], "2030-03-19")).toBe(
      "Blue Team · Member has not replied",
    );
    expect(await rally(["b", "cap"], "2030-05-19")).toMatch(
      /^Blue Team vs Wolves/,
    );
    expect(await rally(["b", "cap"], "2030-03-19", { brief: true })).toMatch(
      /^Blue Team vs Wolves/,
    );
  });

  it("leaves the costly lines out when only the apps held are wanted", async () => {
    expect(
      await sharpening([["blue", "2030-03-17", "20:00", "Wolves"]], {
        brief: true,
      }),
    ).toMatch(/^Session /);
  });

  it("counts what to fix from the office home's own read, only when lines are wanted", async () => {
    await workshop().bootstrap(guildId);
    const stale = () =>
      runInDurableObject(workshop(), (_, { storage }) => {
        storage.sql.exec("UPDATE hollows SET cycles_used = cycle_capacity");
        storage.sql.exec(
          "INSERT INTO requests (user_id, hollow_id, note, created_at) VALUES ('1', 'h', '', 0)",
        );
      });
    await workshop().officeHome(admin);
    await stale();
    expect(line(await workshop().apps(admin), "dashboard")).toBe(
      "Administrator",
    );
    // A pool that cannot be read leaves the home without low rings.
    await runInDurableObject(workshop(), (instance) => {
      Object.assign(instance, {
        syncEquipment: () => Promise.reject(new Error("down")),
      });
    });
    const said = line(await workshop().apps(admin, true), "dashboard");
    const home = await workshop().officeHome(admin);
    expect(home?.sharpening).toMatchObject({ requests: 1, lowRings: null });
    // The home also lists whatever else is wrong, such as a module that is failing.
    const listed = Object.values(officeAttention(home!));
    expect(said).toBe(
      `${listed.reduce((sum, count) => sum + count, 0)} to fix`,
    );
  });
});

describe("Workshop.apps", () => {
  it("answers for the live actor, with Sharpen and no Game day while teams are off", async () => {
    await workshop().bootstrap(guildId);
    const operator = await workshop().apps(admin);
    expect(ids(operator)).toEqual(["player", "sharpening", "dashboard"]);
    const player = await workshop().apps(member(["cap"]));
    expect(ids(player)).toEqual(["player"]);
  });
});

describe("apps over HTTP", () => {
  async function login(
    permissions: string | Record<string, string>,
    servers = [guildId],
  ) {
    // Role permission bits are cached for a minute.
    vi.setSystemTime(Date.now() + 61_000);
    const { outbound } = await import("./setup");
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/users/@me/guilds"))
        return Response.json(
          servers.map((id) => ({ id, name: `Harbor ${id}`, icon: null })),
        );
      if (url.endsWith(`/members/${userId}`))
        return Response.json({ roles: [], user: { username: "Skater" } });
      const roles = /\/guilds\/(\d+)\/roles$/.exec(url)?.[1];
      if (roles)
        return Response.json([
          {
            id: roles,
            name: "everyone",
            permissions:
              typeof permissions === "string"
                ? permissions
                : (permissions[roles] ?? "0"),
          },
        ]);
      if (servers.some((id) => url.endsWith(`/guilds/${id}`)))
        return Response.json({ owner_id: "100000000000000099" });
      throw new Error("Unexpected network request");
    });
    const session = await signedIn({ id: userId, name: "Skater" });
    return session.cookie;
  }

  it("refuses the list to someone who is not signed in", async () => {
    const response = await SELF.fetch("https://sharpen.example/api/apps");
    expect(response.status).toBe(401);
  });

  it("lists the apps a person holds and sends a single app straight to it", async () => {
    await workshop().bootstrap(guildId);
    const cookie = await login("0");
    const list = await SELF.fetch("https://sharpen.example/api/apps", {
      headers: { Cookie: cookie },
    });
    expect(list.status).toBe(200);
    const body = (await list.json()) as {
      apps: {
        id: string;
        name: string;
        route: string;
        servers: { guildId: string }[];
      }[];
    };
    expect(body.apps).toMatchObject([
      { id: "player", name: "Stride", route: "/apps/player" },
    ]);
    expect(body.apps[0]?.servers[0]?.guildId).toBe(guildId);

    const entry = await SELF.fetch("https://sharpen.example/apps", {
      headers: { Cookie: cookie },
      redirect: "manual",
    });
    expect(entry.status).toBe(302);
    expect(entry.headers.get("Location")).toBe(
      `https://sharpen.example/apps/player?guild=${guildId}`,
    );

    // An administrator holds more than one app: the entry shows the list.
    const several = await SELF.fetch("https://sharpen.example/apps", {
      headers: { Cookie: await login("32") },
      redirect: "manual",
    });
    expect(several.status).not.toBe(302);
  });

  it("opens the named server only when the person is in it", async () => {
    const other = "100000000000000777";
    await workshop().bootstrap(guildId);
    await namespace().getByName(other).bootstrap(other);
    const cookie = await login("0", [guildId, other]);
    const open = async (named: string, remembered: string) => {
      const entry = await SELF.fetch(
        `https://sharpen.example/apps?guild=${named}&sig=${signServer(secret, named)}`,
        {
          headers: { Cookie: `${cookie}; sharpen_server=${remembered}` },
          redirect: "manual",
        },
      );
      return entry.headers.get("Location");
    };
    // The named server wins over the remembered one, in either direction.
    expect(await open(other, guildId)).toBe(
      `https://sharpen.example/apps/player?guild=${other}`,
    );
    expect(await open(guildId, other)).toBe(
      `https://sharpen.example/apps/player?guild=${guildId}`,
    );
    // An unavailable server needs an explicit choice, even with a valid signature.
    const stale = "100000000000000888";
    expect(await open(stale, other)).toBeNull();
    const go = await SELF.fetch(
      publicUrl(`/go?guild=${stale}`, CANONICAL_ORIGIN),
      {
        headers: { Cookie: `${cookie}; sharpen_server=${other}` },
        redirect: "manual",
      },
    );
    expect(go.headers.get("Location")).toBe(
      publicUrl(`/apps?guild=${stale}&from=app`, CANONICAL_ORIGIN),
    );
    // Malformed IDs are not trusted server selections.
    for (const named of ["abc", `${guildId}x`])
      expect(await open(named, other), named).toBe(
        `https://sharpen.example/apps/player?guild=${other}`,
      );
  });

  it("opens the requested server’s player app even if the person manages another server", async () => {
    const other = "100000000000000777";
    await workshop().bootstrap(guildId);
    await namespace().getByName(other).bootstrap(other);
    const cookie = await login({ [other]: "32" }, [guildId, other]);
    const entry = await SELF.fetch(
      publicUrl(`/go?guild=${guildId}`, CANONICAL_ORIGIN),
      {
        headers: { Cookie: `${cookie}; sharpen_server=${other}` },
        redirect: "manual",
      },
    );
    expect(entry.headers.get("Location")).toBe(
      publicUrl(`/apps/player?guild=${guildId}`, CANONICAL_ORIGIN),
    );
  });

  it.each(["apps", "profile-servers"])(
    "refreshes an empty %s listing as soon as membership changes",
    async (path) => {
      const installed: string[] = [];
      const cookie = await login("0", installed);
      const read = async (query = "") => {
        const response = await SELF.fetch(
          `https://sharpen.example/api/${path}${query}`,
          {
            headers: { Cookie: cookie },
          },
        );
        expect(response.status).toBe(200);
        return response.json<{
          apps?: unknown[];
          servers?: unknown[];
          installUrl?: string;
        }>();
      };
      const empty = await read();
      expect(empty.apps ?? empty.servers).toEqual([]);
      installed.push(guildId);
      await workshop().bootstrap(guildId);
      const cached = await read();
      expect(cached.apps ?? cached.servers).toEqual([]);
      const current = await read("?refresh=1");
      expect(current.apps ?? current.servers).toHaveLength(1);
      if (path === "apps")
        expect(new URL(empty.installUrl ?? "").hostname).toBe("discord.com");
    },
  );

  it("shows the list when arriving from an app, even for a member with one app", async () => {
    await workshop().bootstrap(guildId);
    const cookie = await login("0");
    const fromApp = await SELF.fetch("https://sharpen.example/apps?from=app", {
      headers: { Cookie: cookie },
      redirect: "manual",
    });
    expect(fromApp.status).not.toBe(302);
  });
});
