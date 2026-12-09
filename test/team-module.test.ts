import { env, runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signServer } from "../src/server-link";
import { type Actor, validateSettings } from "../src/settings";
import { DM_HANDLERS, TEAM_ID } from "../src/team/discord";
import { teamModule } from "../src/team/module";
import type { Workshop } from "../src/workshop";
import {
  admin,
  failure,
  guildId,
  interaction,
  nextId,
  userId,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

// The real team module in both modes; broken mode's stub steps aside for this file.
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const role = "100000000000000031";
const text = (response: unknown) => JSON.stringify(response);
const team = (name = "Blue Team", id = "t1") =>
  runInDurableObject(workshop(), (_, state) => {
    state.storage.sql.exec(
      "INSERT INTO teams (id, name) VALUES (?, ?)",
      id,
      name,
    );
    state.storage.sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
      id,
      role,
    );
  });
/** The Settings write; resolves to the refusal, or "" when it applied. */
const setState = (state: string, who: Actor = admin) =>
  failure((instance) =>
    instance.mutate(who, guildId, {
      requestId: crypto.randomUUID(),
      action: "module-state",
      state,
    }),
  );
const teamCommand = (roles: string[] = []) =>
  interaction({
    data: { name: "team" },
    member: {
      user: { id: userId, username: "Skater" },
      roles,
      permissions: "0",
    },
  });
const component = (custom_id: string) =>
  interaction({ type: 3, data: { custom_id } });
const dm = (custom_id: string) => {
  const {
    guild_id: _g,
    member: _m,
    ...rest
  } = interaction({
    type: 3,
    data: { custom_id },
  });
  return { ...rest, user: { id: userId, username: "Skater" } };
};
const dmId = (action: string, server = guildId) =>
  `tm:dm:${server}:-:${action}`;

describe("team module switch", () => {
  it("ships off: /team answers that teams are off and tm: is refused", async () => {
    expect(text(await workshop().handle(teamCommand()))).toContain(
      "Teams are off",
    );
    expect(
      text(await workshop().handle(component("tm:game:g1:card"))),
    ).toContain("Teams are off");
    expect((await workshop().dashboard(admin)).teamModule).toMatchObject({
      state: "off",
      broken: false,
    });
  });

  it("set up keeps /team off; turning on needs a linked team", async () => {
    expect(await setState("setup")).toBe("");
    expect(text(await workshop().handle(teamCommand()))).toContain(
      "Teams are off",
    );
    expect(await setState("on")).toBe("Link a team to a role first.");
    await team();
    guildRoles([{ id: role }]);
    expect(await setState("on")).toBe("");
    expect((await workshop().dashboard(admin)).teamModule).toMatchObject({
      state: "on",
      withRole: 1,
      noChannel: ["Blue Team"],
    });
  });

  it("refuses a step out of order", async () => {
    expect(await setState("on")).toBe("Set up teams first.");
    expect(await setState("setup")).toBe("");
    await team();
    guildRoles([{ id: role }]);
    expect(await setState("on")).toBe("");
    expect(await setState("setup")).toBe("Teams are already on.");
    expect(await setState("everything")).toBe(
      "Couldn’t change teams. Try again.",
    );
  });

  it("only a server manager changes the state", async () => {
    const sharpener = "100000000000000032";
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { operatorRoleId: sharpener },
    });
    expect(
      await setState("setup", {
        ...admin,
        roles: [sharpener],
        permissions: "0",
      }),
    ).toBe("Only server managers can change settings.");
    expect((await workshop().dashboard(admin)).teamModule.state).toBe("off");
  });

  it("a settings save keeps the state", async () => {
    expect(await setState("setup")).toBe("");
    const { settings } = await workshop().dashboard(admin);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { ...settings, team: { state: "on" } },
    });
    expect((await workshop().dashboard(admin)).teamModule.state).toBe("setup");
    expect(validateSettings({}).team).toMatchObject({ state: "off" });
  });

  it("turning off stops unpublished team posts and keeps posted ones", async () => {
    expect(await setState("setup")).toBe("");
    await team();
    guildRoles([{ id: role }]);
    expect(await setState("on")).toBe("");
    await runInDurableObject(workshop(), (_, state) => {
      for (const [id, message] of [
        ["queued", null],
        ["posted", "m1"],
      ])
        state.storage.sql.exec(
          "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module) VALUES (?, 'team-card', 'c', ?, ?, ?, ?, 'team')",
          id,
          message,
          Date.now() + 86_400_000,
          Date.now() + 86_400_000,
          Date.now() + 86_400_000,
        );
    });
    await runInDurableObject(workshop(), (_, state) => {
      for (const [id, module] of [
        ["game:g:gameday:1", "team"],
        ["sharpen:1", "sharpening"],
      ])
        state.storage.sql.exec(
          "INSERT INTO notices (id, user_id, message, next_attempt, module) VALUES (?, 'u', '{}', 0, ?)",
          id,
          module,
        );
    });
    expect(await setState("off")).toBe("");
    await runInDurableObject(workshop(), (_, state) => {
      expect(
        state.storage.sql
          .exec<{ id: string }>("SELECT id FROM notices")
          .toArray(),
      ).toEqual([{ id: "sharpen:1" }]);
      expect(
        state.storage.sql
          .exec<{ id: string; active: number }>(
            "SELECT id, active FROM posts WHERE module = 'team' ORDER BY id",
          )
          .toArray(),
      ).toEqual([
        { id: "posted", active: 1 },
        { id: "queued", active: 0 },
      ]);
    });
  });
});

/** The guild's roles as Discord returns them; the cached details expire after a minute. */
function guildRoles(roles: { id: string; managed?: boolean }[]) {
  vi.setSystemTime(Date.now() + 61_000);
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith("/roles"))
      return Response.json(
        roles.map((r) => ({ ...r, name: "r", permissions: "0" })),
      );
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected network request in test");
  });
}

describe("turning teams on", () => {
  it("counts only links to a role the guild has and can give", async () => {
    expect(await setState("setup")).toBe("");
    await team();
    guildRoles([]);
    expect(await setState("on")).toBe("Link a team to a role first.");
    guildRoles([{ id: role, managed: true }]);
    expect(await setState("on")).toBe("Link a team to a role first.");
    guildRoles([{ id: role }]);
    expect(await setState("on")).toBe("");
  });

  it("refuses when the role lookup fails, leaving the state and counting nothing", async () => {
    expect(await setState("setup")).toBe("");
    await team();
    vi.setSystemTime(Date.now() + 61_000);
    outbound.mockImplementation(
      async () => new Response("{}", { status: 500 }),
    );
    expect(await setState("on")).toBe("Couldn’t check roles. Try again.");
    expect((await workshop().dashboard(admin)).teamModule).toMatchObject({
      state: "setup",
      withRole: 0,
    });
  });
});

describe("team link access", () => {
  const sharpener = "100000000000000061";
  const managerRole = "100000000000000062";
  const as = (roles: string[]): Actor => ({
    ...admin,
    roles,
    permissions: "0",
  });
  const link = async (
    who: Actor,
    instance: Pick<Workshop, "teamLinks" | "profileMutation"> = workshop(),
  ) => {
    const page = await instance.teamLinks(who);
    return instance.profileMutation(who, {
      requestId: crypto.randomUUID(),
      action: "team-link-roles",
      teamId: "t1",
      roleIds: [role],
      expected: page.links.find((l) => l.id === "t1")?.stamp,
    });
  };
  const settle = async () => {
    await team("Blue Team", "t1");
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec("DELETE FROM team_roles"),
    );
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { operatorRoleId: sharpener, managerRoleIds: [managerRole] },
    });
  };

  it("lets a member with only a Manager role read and link", async () => {
    await settle();
    const who = as([managerRole]);
    expect((await workshop().teamLinks(who)).links).toHaveLength(1);
    expect((await workshop().teams(who)).length).toBe(1);
    await link(who);
    expect((await workshop().teamLinks(who)).links[0]?.roles).toHaveLength(1);
  });

  it("lets a sharpener read but not link", async () => {
    await settle();
    const who = as([sharpener]);
    expect((await workshop().teamLinks(who)).links).toHaveLength(1);
    expect(await failure((w) => link(who, w))).toContain("Only a manager");
  });

  it("refuses an ordinary member", async () => {
    await settle();
    const who = as([]);
    const refusal = "Only server managers and the operator role can do that.";
    expect(await failure((w) => w.teamLinks(who))).toBe(refusal);
    expect(await failure((w) => w.teams(who))).toBe(refusal);
    expect(
      await failure((w) =>
        w.profileMutation(who, {
          requestId: crypto.randomUUID(),
          action: "team-link-roles",
          teamId: "t1",
          roleIds: [role],
        }),
      ),
    ).toContain("Only a manager");
  });
});

describe("tm: custom ids", () => {
  it("never accepts an id past Discord's 100 character limit", () => {
    const longest = `tm:${"a".repeat(20)}:${"b".repeat(40)}:${"c".repeat(20)}:${"d".repeat(14)}`;
    expect(longest).toHaveLength(100);
    expect(TEAM_ID.test(longest)).toBe(true);
    expect(TEAM_ID.test(`${longest}d`)).toBe(false);
    expect(TEAM_ID.test("tm:game:g1:card:arg")).toBe(true);
  });
});

describe("/team and tm: routing", () => {
  const on = async () => {
    expect(await setState("setup")).toBe("");
    await team();
    guildRoles([{ id: role }]);
    expect(await setState("on")).toBe("");
  };

  it("shows the member's team when on", async () => {
    await on();
    expect(text(await workshop().handle(teamCommand()))).toContain(
      "No team access yet",
    );
    const card = text(await workshop().handle(teamCommand([role])));
    expect(card).toContain("Blue Team");
    expect(card).toContain("profile:activity");
  });

  it("answers an unknown scope or an unhandled control with the unknown-interaction reply", async () => {
    await on();
    for (const id of ["tm:zzz:x", "tm:game:g1:card", "tm:offer:o1", "tm:"])
      expect(text(await workshop().handle(component(id)))).toContain(
        "This button expired",
      );
    // A direct-message id pressed in a server is not a control there.
    expect(text(await workshop().handle(component(dmId("open"))))).toContain(
      "This button expired",
    );
  });

  it("answers that teams are unavailable while the module is broken", async () => {
    await on();
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("module-broken:team", "team-0002-links");
    });
    expect(text(await workshop().handle(teamCommand([role])))).toContain(
      "Teams are unavailable",
    );
    expect(
      text(await workshop().handle(component("tm:game:g1:card"))),
    ).toContain("Teams are unavailable");
    expect(await setState("off")).toBe("Teams are unavailable on this server.");
  });
});

describe("direct messages", () => {
  const on = async () => {
    expect(await setState("setup")).toBe("");
    await team();
    guildRoles([{ id: role }]);
    expect(await setState("on")).toBe("");
    // Turning on reads the guild's roles; what follows is counted from here.
    outbound.mockClear();
  };
  const member = (roles: string[]) =>
    outbound.mockImplementation(async () => Response.json({ roles }));

  it("routes a tm:dm: press with the member's live roles", async () => {
    await on();
    const seen: string[][] = [];
    DM_HANDLERS.check = ({ actor, target }) => {
      seen.push([...actor.roles, target.subject]);
      return { type: 6 };
    };
    try {
      member([role]);
      const press = dm(dmId("check"));
      expect(
        await workshop().handleDm(press, "https://sharpen.example"),
      ).toEqual({ type: 6 });
      expect(seen).toEqual([[role, "-"]]);
      expect(outbound).toHaveBeenCalledTimes(1);
      expect(String(outbound.mock.calls[0]?.[0])).toContain(
        `/guilds/${guildId}/members/${userId}`,
      );
    } finally {
      delete DM_HANDLERS.check;
    }
  });

  it("refuses a press for another server without calling Discord", async () => {
    expectLogs("dm_interaction_refused");
    await on();
    const press = dm(dmId("check", "100000000000000099"));
    const refusal = text(await workshop().handleDm(press));
    expect(refusal).toContain("Use Sharpen in a server channel");
    // The link of a refusal never opens the server the button names.
    expect(refusal).toContain("https://sharpen.here/");
    expect(refusal).not.toContain("guild=");
    expect(outbound).not.toHaveBeenCalled();
  });

  it("answers a member who left the server and a failed member check", async () => {
    expectLogs("dm_interaction_refused");
    await on();
    const press = dm(dmId("check"));
    outbound.mockImplementation(
      async () => new Response("{}", { status: 404 }),
    );
    expect(text(await workshop().handleDm(press))).toContain(
      "Not in this server",
    );
    expect(outbound).toHaveBeenCalledTimes(1);
    outbound.mockImplementation(
      async () => new Response("{}", { status: 500 }),
    );
    expect(
      text(await workshop().handleDm({ ...press, id: nextId() })),
    ).toContain("Couldn’t check your team");
  });

  it("answers a duplicate delivery from the ledger without routing again", async () => {
    await on();
    const press = dm(dmId("check"));
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "INSERT INTO replies (id, application_id, token, response, expires_at, next_attempt, in_place) VALUES (?, 'a', 't', '{}', ?, ?, 1)",
        press.id,
        Date.now() + 60_000,
        Date.now() + 60_000,
      );
    });
    expect(await workshop().handleDm(press)).toEqual({ type: 6 });
    expect(outbound).not.toHaveBeenCalled();
  });

  it("answers teams are off and an unknown DM action", async () => {
    const press = dm(dmId("check"));
    member([role]);
    expect(text(await workshop().handleDm(press))).toContain("Teams are off");
    await on();
    member([role]);
    expect(
      text(await workshop().handleDm({ ...press, id: nextId() })),
    ).toContain("This button expired");
  });
});

const bytes = (hex: string) =>
  Uint8Array.from(hex.match(/../g) ?? [], (part) => Number.parseInt(part, 16));
async function signed(payload: object) {
  // RFC 8032 test vector, as in http.test.ts.
  const key = await crypto.subtle.importKey(
    "pkcs8",
    bytes(
      "302e020100300506032b6570042204209d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
    ),
    "Ed25519",
    false,
    ["sign"],
  );
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      "Ed25519",
      key,
      new TextEncoder().encode(timestamp + body),
    ),
  );
  return new Request("https://sharpen.example/interactions", {
    method: "POST",
    body,
    headers: {
      "Content-Type": "application/json",
      "X-Signature-Timestamp": timestamp,
      "X-Signature-Ed25519": Array.from(signature, (n) =>
        n.toString(16).padStart(2, "0"),
      ).join(""),
    },
  });
}

describe("direct-message entry", () => {
  it("sends a tm:dm: press to its server and keeps every other DM refused", async () => {
    const press = dm(dmId("check"));
    outbound.mockImplementation(async () => Response.json({ roles: [] }));
    const routed = await SELF.fetch(await signed(press));
    expect(await routed.text()).toContain("Teams are off");
    const other = dm("sharpen:upcoming");
    const refused = await SELF.fetch(await signed(other));
    const body = await refused.text();
    expect(body).toContain("Open Sharpen");
    expect(body).not.toContain("Teams are off");
  });

  it("still opens the server when the press cannot be completed", async () => {
    expectLogs("interaction_failed");
    const spy = vi.spyOn(env.WORKSHOPS, "getByName").mockReturnValue({
      handleDm: async () => {
        throw new Error("down");
      },
    } as never);
    try {
      const body = await (
        await SELF.fetch(await signed(dm(dmId("check"))))
      ).text();
      expect(body).toContain("Couldn’t complete that");
      expect(body).toContain(
        `https://sharpen.example/?guild=${guildId}&sig=${signServer(env.SESSION_SECRET, guildId)}`,
      );
    } finally {
      spy.mockRestore();
    }
  });
});
