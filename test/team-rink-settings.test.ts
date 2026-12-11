import { runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signCookie } from "../src/auth";
import { stickPuckModule } from "../src/stick-puck/module";
import { SEATTLE } from "../src/stick-puck/packs";
import type {
  GamesLookup,
  RinkEvent,
  TeamCandidate,
} from "../src/stick-puck/types";
import { teamModule } from "../src/team/module";
import { rinkCompanies } from "../src/team/rink/link";
import { guildId, sessionCookie, userId, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { fakeRinks } from "./stick-puck-fixtures";
import { swapModule, useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  // Broken mode registers stubs for both modules; these tests need the real ones (the area lives in Stick and Puck).
  const undo = [swapModule(stickPuckModule), useTeamModule(teamModule)];
  restore = () => {
    for (const run of undo.reverse()) run();
  };
});
afterAll(() => restore());

const COMPANY = rinkCompanies(SEATTLE)[0] as string;
const AGAIN = "Look the team up again.";
const NOT_MANAGER = "Only a manager can change this.";
const teamRole = "100000000000000031";
const otherRole = "100000000000000032";
const captainRole = "100000000000000041";
const alternateRole = "100000000000000042";
const managerRole = "100000000000000043";
const BLUE: TeamCandidate = { id: 501, name: "Blue Team", season: "Winter" };
const RED: TeamCandidate = { id: 502, name: "Red Team", season: "Winter" };

type Call = { serverId: string; company: string; teamId: number };
/** The rink feed, faked: what it answers and what it was told. */
function fakeFeed() {
  const state = {
    lookup: { status: "candidates", candidates: [BLUE, RED] } as GamesLookup,
    events: [] as RinkEvent[],
    fetchedAt: 1 as number | null,
    registerFails: false,
    lookFails: false,
    registered: [] as Call[],
    unregistered: [] as Call[],
    looks: 0,
  };
  const feed = {
    ...fakeRinks({
      week: async () => {
        throw new Error("Unexpected week read");
      },
    }).feed(),
    games: async () => {
      state.looks++;
      if (state.lookFails) throw new Error("feed down");
      return state.lookup;
    },
    registerTeam: async (call: Call) => {
      if (state.registerFails) throw new Error("feed down");
      state.registered.push(call);
    },
    unregisterTeam: async (call: Call) => {
      state.unregistered.push(call);
    },
    gamesStatus: async () => ({ fetchedAt: state.fetchedAt, failing: false }),
    rinkEvents: async () => state.events,
  };
  return { state, feed };
}
let current = fakeFeed();

/** Points the Workshop at the fake feed. */
async function install() {
  current = fakeFeed();
  await runInDurableObject(workshop(), (instance) => {
    const target = instance as unknown as { env: Env };
    target.env = {
      ...target.env,
      RINK_FEEDS: { getByName: () => current.feed },
    } as unknown as Env;
  });
}
async function server(teamsOn = true) {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    sql.exec("DELETE FROM games");
    sql.exec(
      "INSERT INTO sp_settings (id, area) VALUES (1, 'seattle') ON CONFLICT(id) DO UPDATE SET area = 'seattle'",
    );
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team')",
    );
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t2', 'Red Team')",
    );
    for (const [team, role] of [
      ["t1", teamRole],
      ["t2", otherRole],
    ])
      sql.exec(
        "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        role,
      );
    const stored = state.storage.kv.get<object>("settings") ?? {};
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      managerRoleIds: [managerRole],
      organizerRoleId: organizerRole,
    });
    state.storage.kv.put("modules", {
      team: { on: teamsOn, at: 0, by: "test" },
    });
  });
}

type RinkRead = {
  companies: string[];
  names: Record<string, string>;
  links: unknown[];
  candidates: { candidates: unknown[] }[];
};
const json = async (response: Response) => (await response.json()) as RinkRead;
const NONE = { status: "candidates", candidates: [] } as GamesLookup;
const organizerRole = "100000000000000044";

describe("the dashboard row over HTTP", () => {
  const csrf = "rink-csrf";
  const adminRole = "100000000000000050";
  const ranks: Record<string, string[] | null> = {
    sharpener: [organizerRole],
    player: [teamRole],
    captain: [teamRole, captainRole],
    alternate: [teamRole, alternateRole],
    manager: [managerRole],
    administrator: [adminRole],
    "non-member": null,
  };
  async function as(rank: string) {
    vi.setSystemTime(Date.now() + 61_000);
    const roles = ranks[rank];
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/members/${userId}`))
        return roles
          ? Response.json({ roles, user: { username: "Skater" } })
          : new Response(null, { status: 404 });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "0" },
          { id: adminRole, name: "admins", permissions: "8" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      throw new Error("Unexpected network request");
    });
    const cookie = sessionCookie(
      await signCookie(
        { id: userId, name: "Skater", csrf, expires: Date.now() + 600000 },
        "test-session-secret-at-least-32-characters",
      ),
    );
    const get = () =>
      SELF.fetch(
        `https://sharpen.example/api/team/rink?guild=${guildId}&team=t1`,
        { headers: { Cookie: cookie } },
      );
    const post = (body: Record<string, unknown>) =>
      SELF.fetch(`https://sharpen.example/api/team/rink?guild=${guildId}`, {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: "https://sharpen.example",
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf,
        },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          teamId: "t1",
          company: COMPANY,
          ...body,
        }),
      });
    const send = (headers: Record<string, string>) =>
      SELF.fetch(`https://sharpen.example/api/team/rink?guild=${guildId}`, {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Content-Type": "application/json",
          ...headers,
        },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          teamId: "t1",
          company: COMPANY,
          op: "look",
        }),
      });
    return { get, post, send, csrf };
  }

  it.each(["player", "captain", "alternate", "sharpener"])(
    "refuses the %s on both methods",
    async (rank) => {
      expectLogs("request_failed:input");
      await server();
      await install();
      const route = await as(rank);
      const read = await route.get();
      expect([read.status, await read.json()]).toEqual([
        403,
        { error: "Only a manager can see this." },
      ]);
      const write = await route.post({ op: "look" });
      expect([write.status, await write.json()]).toEqual([
        400,
        { error: NOT_MANAGER },
      ]);
      expect(current.state.looks).toBe(0);
    },
  );

  it("refuses a member of another server", async () => {
    await server();
    await install();
    const route = await as("non-member");
    const read = await route.get();
    expect(read.status).toBe(403);
    const write = await route.post({ op: "look" });
    expect(write.status).toBe(403);
    expect(current.state.looks).toBe(0);
  });

  it("names each rink in the read, confirms, then removes the link", async () => {
    await server();
    await install();
    const route = await as("manager");
    const first = await json(await route.get());
    expect(first.companies).toEqual(rinkCompanies(SEATTLE));
    expect(Object.keys(first.names)).toEqual(first.companies);
    expect(first.names).toEqual({
      kraken: "Kraken Community Iceplex",
      snoking: "Sno-King",
    });
    const looked = await (await route.post({ op: "look" })).json();
    expect(looked).toEqual({
      status: "candidates",
      candidates: [BLUE, RED],
    });
    expect(
      await (await route.post({ op: "confirm", rinkTeamId: BLUE.id })).json(),
    ).toEqual({ changed: true });
    const linked = await json(await route.get());
    expect(linked.links).toMatchObject([
      { company: COMPANY, rinkTeamId: BLUE.id, name: BLUE.name },
    ]);
    expect(await (await route.post({ op: "unlink" })).json()).toEqual({
      changed: true,
    });
    expect((await json(await route.get())).links).toEqual([]);
  });

  it("answers the same request twice with the same result", async () => {
    await server();
    await install();
    const route = await as("manager");
    await route.post({ op: "look" });
    const id = crypto.randomUUID();
    const send = () =>
      route.post({ op: "confirm", rinkTeamId: BLUE.id, requestId: id });
    const once = await (await send()).json();
    const twice = await (await send()).json();
    expect(once).toEqual({ changed: true });
    expect(twice).toEqual(once);
    expect(current.state.registered).toHaveLength(1);
    expect((await json(await route.get())).links).toHaveLength(1);
    const gone = crypto.randomUUID();
    const drop = () => route.post({ op: "unlink", requestId: gone });
    expect(await (await drop()).json()).toEqual({ changed: true });
    expect(await (await drop()).json()).toEqual({ changed: true });
  });

  it("answers a look that finds nothing, and keeps no candidates", async () => {
    expectLogs("request_failed:input");
    await server();
    await install();
    current.state.lookup = NONE;
    const route = await as("manager");
    const looked = await route.post({ op: "look" });
    expect(await looked.json()).toEqual(NONE);
    expect(
      (await json(await route.get())).candidates.flatMap(
        (item: { candidates: unknown[] }) => item.candidates,
      ),
    ).toEqual([]);
    const confirm = await route.post({ op: "confirm", rinkTeamId: BLUE.id });
    expect(confirm.status).toBe(400);
    expect(await confirm.json()).toEqual({ error: AGAIN });
  });

  it("serves an administrator the read and the writes", async () => {
    await server();
    await install();
    const route = await as("administrator");
    expect((await route.get()).status).toBe(200);
    expect((await route.post({ op: "look" })).status).toBe(200);
    const confirmed = await route.post({ op: "confirm", rinkTeamId: RED.id });
    expect(await confirmed.json()).toEqual({ changed: true });
    expect((await json(await route.get())).links).toHaveLength(1);
  });

  it("refuses a write without the CSRF token, with a wrong one, or from another origin", async () => {
    await server();
    await install();
    const route = await as("manager");
    const same = {
      Origin: "https://sharpen.example",
      "Sec-Fetch-Site": "same-origin",
    };
    for (const headers of [
      same,
      { ...same, "X-CSRF-Token": "wrong" },
      { "X-CSRF-Token": route.csrf, Origin: "https://evil.example" },
    ]) {
      const response = await route.send(headers);
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.status).toBeLessThan(500);
    }
    expect(current.state.looks).toBe(0);
  });

  it("keeps one link when two confirms for different rink teams arrive at once", async () => {
    expectLogs("request_failed:input");
    await server();
    await install();
    const route = await as("manager");
    await route.post({ op: "look" });
    const [a, b] = await Promise.all([
      route.post({ op: "confirm", rinkTeamId: BLUE.id }),
      route.post({ op: "confirm", rinkTeamId: RED.id }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 400]);
    const read = await json(await route.get());
    expect(read.links).toHaveLength(1);
    expect(
      current.state.registered.length - current.state.unregistered.length,
    ).toBe(1);
  });

  it("removes a link while its candidates are still kept", async () => {
    await server();
    await install();
    const route = await as("manager");
    await route.post({ op: "look" });
    await route.post({ op: "confirm", rinkTeamId: BLUE.id });
    await route.post({ op: "look" });
    expect((await json(await route.get())).candidates).toHaveLength(1);
    const dropped = await route.post({ op: "unlink" });
    expect(await dropped.json()).toEqual({ changed: true });
    const read = await json(await route.get());
    expect(read.links).toEqual([]);
    expect(current.state.unregistered).toHaveLength(1);
  });

  it("refuses a look the feed cannot answer and keeps nothing", async () => {
    expectLogs("request_failed:internal");
    await server();
    await install();
    const route = await as("manager");
    current.state.lookFails = true;
    const failed = await route.post({ op: "look" });
    expect(failed.status).toBeGreaterThanOrEqual(400);
    const read = await json(await route.get());
    expect(read.candidates).toEqual([]);
    expect(read.links).toEqual([]);
  });
});
