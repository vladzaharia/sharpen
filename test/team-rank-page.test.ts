import { runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "../src/settings";
import { teamModule } from "../src/team/module";
import { admin, failure, guildId, userId, workshop } from "./helpers";
import { signedIn } from "./session";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

// The real team module in both modes; broken mode's stub steps aside for this file.
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const teamRole = "100000000000000031";
const captainRole = "100000000000000041";
const alternateRole = "100000000000000042";
const managerRole = "100000000000000043";
const person = (n: number, roles: string[]): Actor => ({
  id: `1000000000000001${String(n).padStart(2, "0")}`,
  name: `Player ${n}`,
  roles,
  permissions: "0",
});

/** One team "Blue Team" linked to a role; Teams on or off. */
async function server(on: boolean) {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team')",
    );
    state.storage.sql.exec(
      "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    const stored = state.storage.kv.get<object>("settings") ?? {};
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      managerRoleIds: [managerRole],
      team: {},
    });
    state.storage.kv.put("modules", { team: { on, at: 0, by: "test" } });
  });
}
const register = (actor: Actor) =>
  workshop().profileMutation(actor, {
    requestId: crypto.randomUUID(),
    action: "profile-save",
    name: actor.name,
    number: "9",
    team: "Independent",
    preferredHollow: "radius-1_2",
    currentHollow: "radius-1_2",
    currentHollowConfirmed: true,
  });
const personId = (actor: Actor) =>
  runInDurableObject(
    workshop(),
    (_, state) =>
      state.storage.sql
        .exec<{ person_id: string }>(
          "SELECT person_id FROM profiles WHERE discord_id = ?",
          actor.id,
        )
        .one().person_id,
  );
const write = (who: Actor, body: Record<string, unknown>) =>
  failure((instance) =>
    instance.profileMutation(who, {
      requestId: crypto.randomUUID(),
      teamId: "t1",
      ...body,
    }),
  );
const rows = async (who: Actor = admin) =>
  (await workshop().teamPage(who, "t1"))?.members.map((member) => [
    member.name,
    member.rank,
    member.override,
    member.inactive,
    member.eligible,
  ]);

describe("team page", () => {
  it("is unreachable while Teams is off", async () => {
    await server(false);
    expect(await failure((w) => w.teamPage(admin, "t1"))).toBe(
      "Teams are off.",
    );
    const member = person(1, [teamRole]);
    await register(member);
    expect(
      await write(admin, {
        action: "team-rank-set",
        personId: await personId(member),
        rank: "captain",
      }),
    ).toBe("Teams are off.");
  });

  it("gives the team page its message settings, and the dashboard the defaults only while Teams is on", async () => {
    await server(false);
    expect((await workshop().dashboard(admin)).messageDefaults).toBeNull();
    await server(true);
    const defaults = (await workshop().dashboard(admin)).messageDefaults;
    expect(defaults).toMatchObject({ open_days: 7, max_lines: 3 });
    const page = await workshop().teamPage(admin, "t1");
    expect(page?.messages).toMatchObject({
      overrides: [],
      next: null,
      settings: { open_days: 7 },
    });
  });

  it("lists members with their effective rank and only the team's C/A and managers may open it", async () => {
    await server(true);
    const captain = person(1, [teamRole, captainRole]);
    const player = person(2, [teamRole]);
    const outsider = person(3, []);
    for (const who of [captain, player, outsider]) await register(who);
    expect(await rows()).toEqual([
      ["Player 1", "captain", null, false, true],
      ["Player 2", "player", null, false, true],
    ]);
    expect((await workshop().teamPage(admin, "t1"))?.administrator).toBe(true);
    // A Captain of the team reads it, without writing.
    const asCaptain = await workshop().teamPage(captain, "t1");
    expect(asCaptain?.administrator).toBe(false);
    // The lineup method is a manager's, not an administrator's: the page says who may set it.
    expect(asCaptain?.manager).toBe(false);
    const asManager = await workshop().teamPage(
      { ...person(4, [managerRole]), permissions: "0" },
      "t1",
    );
    expect(asManager).toMatchObject({ administrator: false, manager: true });
    expect(await workshop().teamPage(player, "t1")).toBeNull();
    expect(await workshop().teamPage(outsider, "t1")).toBeNull();
    expect(
      await workshop().teamPage(person(4, [managerRole]), "t1"),
    ).not.toBeNull();
    expect(await workshop().teamPage(admin, "missing")).toBeNull();
  });

  it("sets, audits and clears a rank override, once per delivery", async () => {
    await server(true);
    const player = person(2, [teamRole]);
    await register(player);
    const id = await personId(player);
    const requestId = crypto.randomUUID();
    const set = { action: "team-rank-set", personId: id, rank: "alternate" };
    for (let i = 0; i < 2; i++)
      await workshop().profileMutation(admin, {
        requestId,
        teamId: "t1",
        ...set,
      });
    expect(await rows()).toEqual([
      ["Player 2", "alternate", "alternate", false, true],
    ]);
    const page = await workshop().teamPage(admin, "t1");
    expect(page?.history.map((row) => row.what)).toEqual([
      "Player 2 set to Alternate",
    ]);
    expect(page?.history[0]?.who).toBe("Operator");
    expect(
      await write(admin, { action: "team-rank-clear", personId: id }),
    ).toBe("");
    expect(
      (await workshop().teamPage(admin, "t1"))?.history.map((row) => row.what),
    ).toEqual(["Player 2 back to roles", "Player 2 set to Alternate"]);
  });

  it("refuses a rank for a member who is not on the team and keeps an inactive override until cleared", async () => {
    await server(true);
    const outsider = person(3, []);
    await register(outsider);
    expect(
      await write(admin, {
        action: "team-rank-set",
        personId: await personId(outsider),
        rank: "captain",
      }),
    ).toBe("Not on Blue Team.");
    // Someone on the team gets an override, then loses the role.
    const player = person(2, [teamRole]);
    await register(player);
    const id = await personId(player);
    await write(admin, {
      action: "team-rank-set",
      personId: id,
      rank: "captain",
    });
    await register({ ...player, roles: [] });
    // The cached roles refresh on a member sync; a re-registration with no roles does too.
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "UPDATE profiles SET roles = '[]' WHERE person_id = ?",
        id,
      ),
    );
    expect(await rows()).toEqual([["Player 2", null, "captain", true, false]]);
    expect(
      await write(admin, { action: "team-rank-clear", personId: id }),
    ).toBe("");
    expect(await rows()).toEqual([]);
  });

  it("keeps a letter for a hand-added player without an account, and opens nothing", async () => {
    await server(true);
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "INSERT INTO people (id, name, number, origin) VALUES ('hand', 'Dolo', '7', 'manual')",
      );
      state.storage.sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'hand', 'test', 0)",
      );
    });
    expect(
      await write(admin, {
        action: "team-rank-set",
        personId: "hand",
        rank: "alternate",
      }),
    ).toBe("");
    const page = await workshop().teamPage(admin, "t1");
    expect(page?.members[0]).toMatchObject({
      rank: null,
      override: "alternate",
      inactive: false,
      eligible: false,
      reason: "account",
    });
  });

  it("lets only an administrator write ranks", async () => {
    await server(true);
    const player = person(2, [teamRole]);
    await register(player);
    const manager = { ...person(4, [managerRole]), permissions: "0" };
    const sharpener = await write(manager, {
      action: "team-rank-set",
      personId: await personId(player),
      rank: "captain",
    });
    expect(sharpener).not.toBe("");
    expect(await rows()).toEqual([["Player 2", "player", null, false, true]]);
  });
});

describe("team page route", () => {
  let csrf = "";
  const fetchPage = async (id: string) => {
    vi.setSystemTime(Date.now() + 61_000);
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/members/${userId}`))
        return Response.json({ roles: [], user: { username: "Skater" } });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "32" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      throw new Error("Unexpected network request");
    });
    const session = await signedIn({ id: userId, name: "Skater" });
    csrf = session.csrf;
    return SELF.fetch(
      `https://sharpen.example/api/team/team?guild=${guildId}&id=${id}`,
      { headers: { Cookie: session.cookie } },
    );
  };
  it("answers the page when Teams is on and 404 for a missing team", async () => {
    await server(false);
    await server(true);
    const response = await fetchPage("t1");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      team: { id: "t1", name: "Blue Team" },
      administrator: true,
      csrf,
    });
    expect((await fetchPage("missing")).status).toBe(404);
  });
});
