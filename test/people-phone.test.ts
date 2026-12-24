import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PHONE_CLEARED,
  PHONE_REFUSED,
  PHONE_WHO,
  PHONE_WHO_THEIRS,
  REQUEST_OUT_OF_DATE,
} from "../src/copy";
import { teamModule } from "../src/team/module";
import { setPhone } from "../src/team/phone";
import {
  admin,
  failure,
  guildId,
  interaction,
  namespace,
  registerPlayer,
  workshop,
} from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const inServer = <T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => run(state.storage.sql, state.storage)),
  );

const manager = {
  id: "200000000000000001",
  name: "Manager",
  roles: ["mgr"],
  permissions: "0",
};
const player = { ...manager, id: "200000000000000002", roles: ["plr"] };
const captain = { ...manager, id: "200000000000000003", roles: ["cap"] };

const seed = () =>
  inServer((sql, storage) => {
    storage.kv.put("guild-id", guildId);
    const stored = storage.kv.get<object>("settings") ?? {};
    storage.kv.put("settings", {
      ...stored,
      managerRoleIds: ["mgr"],
      captainRoleId: "cap",
      alternateRoleId: "alt",
    });
    storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    sql.exec("INSERT INTO people (id, name, number) VALUES ('p1', 'P', '1')");
  });

const save = (
  actor: typeof manager,
  phone: string,
  requestId = crypto.randomUUID(),
  personId = "p1",
) => workshop().savePlayerPhone(actor, { requestId, personId, phone });
const stored = () =>
  inServer(
    (sql) =>
      sql
        .exec<{ phone: string }>(
          "SELECT phone FROM person_phones WHERE person_id = 'p1'",
        )
        .toArray()[0]?.phone ?? null,
  );
const audit = () =>
  inServer((sql) =>
    sql
      .exec<{ after: string; actor_id: string }>(
        "SELECT after, actor_id FROM team_audit WHERE subject = 'phone' ORDER BY id",
      )
      .toArray(),
  );

describe("a manager's phone field", () => {
  it("manager phone edit audited", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    expect(await save(manager, "(415) 555-0132")).toEqual({
      result: { saved: true },
    });
    expect(await stored()).toBe("+14155550132");
    expect(await save(manager, "415 555 0133")).toEqual({
      result: { saved: true },
    });
    expect(await save(admin, "")).toEqual({ result: { saved: true } });
    expect(await stored()).toBeNull();
    expect(await audit()).toEqual([
      { after: "set", actor_id: manager.id },
      { after: "changed", actor_id: manager.id },
      { after: "cleared", actor_id: admin.id },
    ]);
  });

  it("a repeated request answers the same and writes once", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    const id = crypto.randomUUID();
    await save(manager, "415 555 0132", id);
    await save(manager, "415 555 0132", id);
    expect(await audit()).toHaveLength(1);
    expect(await save(manager, "415 555 0132", id, "other")).toEqual({
      error: expect.any(String),
    });
    // The number is not kept in the ledger.
    const ledger = await inServer((sql) =>
      JSON.stringify(sql.exec("SELECT * FROM mutations").toArray()),
    );
    expect(ledger).not.toContain("5550132");
    // Nor a bare SHA-256 of it, which could be guessed number by number.
    const bare = [
      ...new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(`${id}:+14155550132`),
        ),
      ),
    ]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    expect(ledger).not.toContain(bare);
    expect(ledger).toMatch(/[a-f\d]{64}/);
  });

  it("the same request with another number is refused and writes nothing", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    const id = crypto.randomUUID();
    await save(manager, "415 555 0132", id);
    expect(await save(manager, "415 555 0199", id)).toEqual({
      error: REQUEST_OUT_OF_DATE,
    });
    expect(await stored()).toBe("+14155550132");
    expect(await save(manager, "(415) 555-0132", id)).toEqual({
      result: { saved: true },
    });
  });

  it("refuses a player, a Captain, a bad number, an unknown person and a paused server", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    for (const actor of [player, captain])
      expect(await save(actor, "415 555 0132")).toHaveProperty("error");
    expect(await save(manager, "not a number")).toHaveProperty("error");
    expect(await save(manager, "415 555 0132", undefined, "nobody")).toEqual({
      error: "Player not found.",
    });
    expect(await stored()).toBeNull();
    await inServer((_, storage) => storage.kv.put("suspended", true));
    expect(await save(manager, "415 555 0132")).toHaveProperty("error");
    expect(await stored()).toBeNull();
  });

  it("only a manager or administrator reads the number for the form", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    await save(manager, "415 555 0132");
    expect(await workshop().personPhone(manager, "p1")).toEqual({
      phone: "+14155550132",
    });
    expect(await workshop().personPhone(admin, "p1")).toEqual({
      phone: "+14155550132",
    });
    expect(await workshop().personPhone(player, "p1")).toBeNull();
    expect(await workshop().personPhone(captain, "p1")).toBeNull();
  });
});

describe("who sees a phone number", () => {
  it("names whose Captains and Alternates see it", () => {
    expect(PHONE_WHO).toBe("Your Captains, Alternates and managers see it");
    expect(PHONE_WHO_THEIRS).toBe(
      "Their Captains, Alternates and managers see it.",
    );
  });
});

describe("a number is forgotten when its owner is gone from the server", () => {
  const SNOW = ["300000000000000001", "300000000000000002"];
  const sync = (listed: string[]) => {
    outbound.mockImplementation(async () =>
      Response.json(
        listed.map((id) => ({ user: { id, username: id }, roles: [] })),
      ),
    );
    return runInDurableObject(workshop(), async (instance, state) => {
      state.storage.kv.put("guild-id", guildId);
      state.storage.kv.put("member-sync", {
        after: "0",
        count: 0,
        next: 0,
        completedAt: null,
        error: null,
      });
      await (
        instance as unknown as { syncMemberPage: () => Promise<void> }
      ).syncMemberPage();
    });
  };
  const phones = () =>
    inServer((sql) =>
      sql
        .exec<{ person_id: string }>(
          "SELECT person_id FROM person_phones ORDER BY person_id",
        )
        .toArray()
        .map((row) => row.person_id),
    );

  it("a finished member pass drops the number of someone it did not list, and keeps the rest", async () => {
    await workshop().bootstrap(guildId);
    await inServer((sql) => {
      for (const [index, id] of SNOW.entries()) {
        sql.exec(
          "INSERT INTO people (id, name) VALUES (?, ?)",
          `x${index}`,
          id,
        );
        sql.exec(
          "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, '[]')",
          id,
          `x${index}`,
        );
        sql.exec(
          "INSERT INTO person_phones (person_id, phone, set_by, set_at) VALUES (?, '+14155550100', 'x', 0)",
          `x${index}`,
        );
      }
    });
    await sync([SNOW[0] as string]);
    expect(await phones()).toEqual(["x0"]);
  });

  it("removes rink intentions only after a nonempty complete member pass", async () => {
    await workshop().bootstrap(guildId);
    const rows = (sql: SqlStorage) =>
      sql
        .exec<{ user_id: string }>(
          "SELECT user_id FROM sp_going ORDER BY user_id",
        )
        .toArray()
        .map((r) => r.user_id);
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO sp_arenas (pack_id, week_start, rink_id) VALUES ('seattle', '2026-12-14', 'kraken')",
      );
      for (const id of SNOW)
        sql.exec(
          "INSERT INTO sp_going (pack_id, week_start, rink_id, session_key, user_id, joined_at) VALUES ('seattle','2026-12-14','kraken','s',?,1)",
          id,
        );
    });
    await sync([]);
    expect(await inServer(rows)).toEqual(SNOW);
    await sync([SNOW[0] as string]);
    expect(await inServer(rows)).toEqual(SNOW.slice(0, 1));
    expect(
      await inServer(
        (sql) =>
          sql
            .exec<{ going_rev: number }>("SELECT going_rev FROM sp_arenas")
            .one().going_rev,
      ),
    ).toBe(1);
  });

  /** Pages of 1000 ids that follow the `after` cursor; the last page is short. */
  const BASE = 400000000000000000n;
  const pages = (total: number) => {
    const ids = Array.from({ length: total }, (_, n) =>
      String(BASE + BigInt(n)),
    );
    outbound.mockImplementation(async (input: unknown) => {
      const after = BigInt(
        new URL(
          String(input instanceof Request ? input.url : input),
        ).searchParams.get("after") ?? "0",
      );
      const list = ids.filter((id) => BigInt(id) > after).slice(0, 1000);
      return Response.json(
        list.map((id) => ({ user: { id, username: id }, roles: [] })),
      );
    });
    return ids;
  };
  const step = (job?: Record<string, unknown>) =>
    runInDurableObject(workshop(), async (instance, state) => {
      state.storage.kv.put("guild-id", guildId);
      if (job)
        state.storage.kv.put("member-sync", {
          after: "0",
          count: 0,
          next: 0,
          completedAt: null,
          error: null,
          ...job,
        });
      else {
        const now =
          state.storage.kv.get<Record<string, unknown>>("member-sync");
        state.storage.kv.put("member-sync", { ...now, next: 0 });
      }
      await (
        instance as unknown as { syncMemberPage: () => Promise<void> }
      ).syncMemberPage();
      return state.storage.kv.get<{
        after: string;
        completedAt: number | null;
      }>("member-sync");
    });
  const gone = async () => {
    await workshop().bootstrap(guildId);
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO people (id, name) VALUES ('x0', 'A'), ('nophone', 'B')",
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'x0', '[]')",
        SNOW[0],
      );
      sql.exec(
        "INSERT INTO person_phones (person_id, phone, set_by, set_at) VALUES ('x0', '+14155550100', 'x', 0), ('nophone', '+14155550101', 'x', 0)",
      );
    });
  };

  it("a pass over several pages forgets whoever no page listed, and never someone with a number and no account", async () => {
    await gone();
    pages(1500);
    expect((await step({}))?.completedAt).toBeNull();
    expect((await step())?.completedAt).not.toBeNull();
    expect(await phones()).toEqual(["nophone"]);
  });

  it("a failure between pages then a resume still forgets, and a restart mid-pass keeps the list", async () => {
    await gone();
    pages(1500);
    await step({});
    outbound.mockImplementation(
      async () => new Response("{}", { status: 500 }),
    );
    await step();
    pages(1500);
    await evictDurableObject(workshop());
    expect((await step())?.completedAt).not.toBeNull();
    expect(await phones()).toEqual(["nophone"]);
  });

  it("a pass that began mid-way forgets nobody", async () => {
    await gone();
    pages(1500);
    // The state a server is in when this ships partway through a pass: a cursor and nothing seen.
    const last = String(BASE + 999n);
    expect(
      (await step({ after: last, count: 1000 }))?.completedAt,
    ).not.toBeNull();
    expect(await phones()).toEqual(["nophone", "x0"]);
  });

  it("an empty listing forgets nothing", async () => {
    await workshop().bootstrap(guildId);
    await inServer((sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('x0', 'A')");
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'x0', '[]')",
        SNOW[0],
      );
      sql.exec(
        "INSERT INTO person_phones (person_id, phone, set_by, set_at) VALUES ('x0', '+14155550100', 'x', 0)",
      );
    });
    await sync([]);
    expect(await phones()).toEqual(["x0"]);
  });
});

// Keys of the operator's person read before the manager variant existed.
const OPERATOR_PROFILE_KEYS = [
  "avatar",
  "codes",
  "current_hollow",
  "discord_id",
  "discord_name",
  "history",
  "name",
  "person",
  "preferred_hollow",
  "registered_at",
  "reservations",
  "team",
  "team_name",
  "used_hollows",
];

describe("a manager's People reads", () => {
  const target = "200000000000000009";
  const prepare = async () => {
    await workshop().bootstrap(guildId);
    await seed();
    await registerPlayer(target);
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO skate_labels (id, code, label, profile_id, created_at, batch_id) VALUES ('l1', 'ABCDEFGH', 'Pair', ?, 1, 'b1')",
        target,
      );
      sql.exec(
        "INSERT INTO events (kind, session_id, user_id, hollow_id, created_at) VALUES ('completed', 's1', ?, 'radius-1_2', 1)",
        target,
      );
    });
  };

  it("manager reads a person without codes, history or hollows", async () => {
    await prepare();
    const read = await workshop().profile(manager, target);
    expect(read.person.name).toBe(`Skater ${target.slice(-3)}`);
    expect(read.person.number).toBe("87");
    expect(read.codes).toEqual([]);
    expect(read.reservations).toEqual([]);
    expect(read.history).toEqual([]);
    expect(read.used_hollows).toEqual([]);
    expect(read.preferred_hollow).toBeNull();
    expect(read.current_hollow).toBeNull();
  });

  it("operator person read is unchanged", async () => {
    await prepare();
    const read = await workshop().profile(admin, target);
    expect(Object.keys(read).sort()).toEqual(OPERATOR_PROFILE_KEYS);
    expect(read.codes).toHaveLength(1);
    expect(read.used_hollows).toHaveLength(1);
    expect(read.preferred_hollow).toBe("radius-1_2");
  });

  it("a manager sees their own sharpening details only on their own profile", async () => {
    await prepare();
    const owner = { ...manager, id: target };
    const own = await workshop().profile(owner);
    expect(own.codes).toHaveLength(1);
    expect(own.history).toHaveLength(1);
    const directory = await workshop().profileDirectory(owner);
    const listed = directory.profiles.find(
      (person) => person.discord_id === target,
    );
    expect(listed).toEqual({
      ...own,
      preferred_hollow: null,
      current_hollow: null,
      codes: [],
      reservations: [],
      history: [],
      used_hollows: [],
    });
  });

  it("manager lists people by name, number and team only", async () => {
    await prepare();
    const list = await workshop().profileDirectory(manager);
    expect(list.profiles.map((p) => p.discord_id)).toContain(target);
    for (const profile of list.profiles) {
      expect(profile.codes).toEqual([]);
      expect(profile.preferred_hollow).toBeNull();
      expect(profile.used_hollows).toEqual([]);
    }
    expect(list.sync).toBeNull();
    await registerPlayer("200000000000000088");
    const match = await workshop().profileDirectory(
      manager,
      `Skater ${target.slice(-3)}`,
    );
    expect(match.profiles.map((profile) => profile.discord_id)).toEqual([
      target,
    ]);
    expect(match.total).toBe(1);
    expect(
      (await workshop().profileDirectory(manager, "absent name", 100)).total,
    ).toBe(0);
    const operatorList = await workshop().profileDirectory(admin);
    expect(
      operatorList.profiles.find((p) => p.discord_id === target)?.codes,
    ).toHaveLength(1);
  });

  it("a player and a Captain still cannot read another person or the list", async () => {
    await prepare();
    for (const actor of [player, captain]) {
      expect(await failure((w) => w.profile(actor, target))).toContain(
        "Only server managers",
      );
      expect(await failure((w) => w.profileDirectory(actor))).toContain(
        "Only server managers",
      );
    }
  });
});

describe("a person's say over the number Captains hold", () => {
  const owner = "200000000000000002";
  const stranger = "200000000000000009";
  const profile = (discordId: string, personId: string) =>
    inServer((sql) =>
      sql.exec(
        "INSERT OR IGNORE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, '[]')",
        discordId,
        personId,
      ),
    );
  const notices = () =>
    inServer((sql) =>
      sql
        .exec<{ id: string; user_id: string }>(
          "SELECT id, user_id FROM notices WHERE id LIKE 'phone-set:%'",
        )
        .toArray(),
    );
  const clearPress = (userId: string) => {
    const {
      guild_id: _g,
      member: _m,
      ...rest
    } = interaction({
      type: 3,
      data: { custom_id: `tm:dm:${guildId}:-:phone-clear` },
      message: { flags: 0 } as never,
    });
    return workshop().handleDm({
      ...rest,
      user: { id: userId, username: "u" },
    });
  };
  const held = (personId: string) =>
    inServer(
      (sql) =>
        sql
          .exec<{ phone: string }>(
            "SELECT phone FROM person_phones WHERE person_id = ?",
            personId,
          )
          .toArray()[0]?.phone ?? null,
    );

  it("refuses a manager's write after the person refused, and a self-save lifts it", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    await inServer((sql) =>
      setPhone(sql, "p1", "p1", "", 1, {
        roles: { captainRoleId: "c", alternateRoleId: "a" },
      }),
    );
    expect(await workshop().personPhone(manager, "p1")).toEqual({
      phone: null,
      refused: true,
    });
    await profile(owner, "p1");
    expect(
      await workshop().personPhone({ ...manager, id: owner }, "p1"),
    ).toEqual({ phone: null });
    expect(await workshop().personPhone(player, "p1")).toBeNull();
    expect(await workshop().personPhone(captain, "p1")).toBeNull();
    const otherGuild = "100000000000000078";
    const other = namespace().getByName(otherGuild);
    await other.bootstrap(otherGuild);
    await runInDurableObject(other, (_, state) => {
      state.storage.kv.put("modules", {
        team: { on: true, at: 0, by: "test" },
      });
      state.storage.sql.exec(
        "INSERT INTO people (id, name, number) VALUES ('p1', 'Other', '1')",
      );
    });
    expect(await other.personPhone(admin, "p1")).toEqual({ phone: null });
    expect(
      await other.savePlayerPhone(admin, {
        requestId: crypto.randomUUID(),
        personId: "p1",
        phone: "4155550110",
      }),
    ).toEqual({ result: { saved: true } });
    expect(await other.personPhone(admin, "p1")).toEqual({
      phone: "+14155550110",
    });
    expect(await workshop().personPhone(admin, "p1")).toEqual({
      phone: null,
      refused: true,
    });
    expect(await save(manager, "415 555 0132")).toEqual({
      error: PHONE_REFUSED,
    });
    expect(await stored()).toBeNull();
    await inServer((sql) =>
      setPhone(sql, "p1", "p1", "415 555 0100", 2, {
        roles: { captainRoleId: "c", alternateRoleId: "a" },
      }),
    );
    expect(await workshop().personPhone(manager, "p1")).toEqual({
      phone: "+14155550100",
    });
    expect(await save(manager, "415 555 0132")).toEqual({
      result: { saved: true },
    });
  });

  it("tells the person once however the request is delivered, and keeps the notice across a restart", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    await profile(owner, "p1");
    const first = crypto.randomUUID();
    await save(manager, "415 555 0132", first);
    // Another request changes the number, then request A arrives again later.
    await save(manager, "415 555 0133");
    await evictDurableObject(workshop());
    expect(await save(manager, "415 555 0132", first)).toEqual({
      result: { saved: true },
    });
    // The replay did not run again: the number is the later one, and still one notice.
    expect(await held("p1")).toBe("+14155550133");
    expect(await notices()).toHaveLength(1);
    expect((await notices())[0]?.user_id).toBe(owner);
  });

  it("wakes the alarm at or before the notice is due", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    await profile(owner, "p1");
    await save(manager, "415 555 0132");
    const due = await inServer(
      (sql) =>
        sql
          .exec<{ next_attempt: number }>(
            "SELECT next_attempt FROM notices WHERE id LIKE 'phone-set:%'",
          )
          .toArray()[0]?.next_attempt,
    );
    const alarm = await runInDurableObject(workshop(), (_, state) =>
      state.storage.getAlarm(),
    );
    expect(due).toBeDefined();
    expect(alarm).not.toBeNull();
    expect(alarm as number).toBeLessThanOrEqual((due as number) * 1000 + 1000);
  });

  it("lets the person add a number from the confirmation, which lifts the refusal", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    await profile(owner, "p1");
    outbound.mockImplementation(async () =>
      Response.json({ roles: [], user: { id: owner } }),
    );
    const press = (custom_id: string, type = 3, extra: object = {}) => {
      const {
        guild_id: _g,
        member: _m,
        ...rest
      } = interaction({
        type,
        data: { custom_id, ...extra },
        message: { flags: 0 } as never,
      });
      return workshop().handleDm({
        ...rest,
        user: { id: owner, username: "u" },
      });
    };
    const submit = (value: string) =>
      press(`tm:dm:${guildId}:-:phone-submit`, 5, {
        components: [
          {
            type: 18,
            component: { type: 4, custom_id: "phone", value },
          },
        ],
      });
    const cleared = JSON.stringify(await clearPress(owner));
    expect(cleared).toContain("Add my number");
    expect(cleared).toContain(`tm:dm:${guildId}:-:phone-change`);
    expect(cleared).not.toContain('"url"');
    const modal = JSON.stringify(
      await press(`tm:dm:${guildId}:-:phone-change`),
    );
    expect(modal).toContain('"type":9');
    expect(modal).toContain(PHONE_WHO);
    // A number that does not pass comes back privately, with a way to try again.
    const bad = JSON.stringify(await submit("12"));
    expect(bad).toContain("phone-change");
    expect(bad).toContain("Try again");
    expect(bad).toContain('"flags":');
    expect(await held("p1")).toBeNull();
    expect(await save(manager, "415 555 0132")).toEqual({
      error: PHONE_REFUSED,
    });
    expect(JSON.stringify(await submit("415 555 0100"))).toContain(
      "Number saved",
    );
    expect(await held("p1")).toBe("+14155550100");
    expect(await save(manager, "415 555 0132")).toEqual({
      result: { saved: true },
    });
  });

  it("clears for the person who presses, and for nobody else", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    await profile(owner, "p1");
    await inServer((sql) => {
      sql.exec("INSERT INTO people (id, name, number) VALUES ('p2', 'Q', '2')");
      setPhone(sql, "p2", "p2", "415 555 0199", 1, {
        roles: { captainRoleId: "c", alternateRoleId: "a" },
      });
    });
    await profile(stranger, "p2");
    await save(manager, "415 555 0132");
    outbound.mockImplementation(async () =>
      Response.json({ roles: [], user: { id: stranger } }),
    );
    // A forged press from someone else acts on their own number only.
    expect(JSON.stringify(await clearPress(stranger))).toContain(PHONE_CLEARED);
    expect(await held("p1")).toBe("+14155550132");
    expect(await held("p2")).toBeNull();
    outbound.mockImplementation(async () =>
      Response.json({ roles: [], user: { id: owner } }),
    );
    const done = JSON.stringify(await clearPress(owner));
    expect(done).toContain(PHONE_CLEARED);
    expect(done).toContain("Nobody but you can add one again");
    expect(done).not.toContain("phone-clear");
    expect(await held("p1")).toBeNull();
    expect(await save(manager, "415 555 0132")).toEqual({
      error: PHONE_REFUSED,
    });
  });
});
