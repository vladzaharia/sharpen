/** Asks across servers: one object per person, and what two servers make of it. */
import {
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AskLedger } from "../src/ask-ledger";
import { DELETE_ACCOUNT } from "../src/core/app-head";
import type { Env } from "../src/env";
import { publicUrl } from "../src/hosts";
import { DELETE_AFTER_MS } from "../src/server-deletion";
import {
  claimYes,
  countAsk,
  releasePersonClaims,
  settleClaims,
} from "../src/team/ask-claims";
import { teamModule } from "../src/team/module";
import { replyAskFor, startAsk } from "../src/team/sub-asks";
import { guildId, interaction, namespace, userId } from "./helpers";
import { signedIn } from "./session";
import { allowNoControl, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const OTHER = "100000000000000099";
const SUB = "100000000000000051";
const NEXT = "100000000000000052";
const QUIET = {
  timeZone: "America/Los_Angeles",
  team: { quietStart: "03:00", quietEnd: "03:01" },
};
const now = () => Math.floor(Date.now() / 1000);
/** Three days after the clock every test runs at. */
const HOUR = Date.parse("2030-01-04T20:00:00Z") / 1000;
const workshopOf = (guild: string) => namespace().getByName(guild);
const LEDGERS = env.ASK_LEDGERS as unknown as DurableObjectNamespace<AskLedger>;
const ledger = (id = SUB) => LEDGERS.getByName(id);
const inServer = <T>(
  guild: string,
  run: (storage: DurableObjectStorage) => T,
) => runInDurableObject(workshopOf(guild), (_, state) => run(state.storage));

/** What the person's ledger holds; no tables at all once it has nothing left. */
const held = (id = SUB) =>
  runInDurableObject(ledger(id), (_, { storage }) => {
    const has = (table: string) =>
      storage.sql
        .exec("SELECT 1 FROM sqlite_master WHERE name = ?", table)
        .toArray().length > 0;
    return {
      claims: has("claims")
        ? storage.sql
            .exec<{ starts_at: number; confirmed: number }>(
              "SELECT starts_at, confirmed FROM claims ORDER BY starts_at",
            )
            .toArray()
        : [],
      asks: has("asks")
        ? storage.sql.exec("SELECT id FROM asks").toArray()
        : [],
      tables: has("claims") || has("asks"),
    };
  });

/** One club with one game at the hour, and an ask of both subs. */
async function club(guild: string, team: string) {
  return await inServer(guild, (storage) => {
    const { sql } = storage;
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', ?)", team);
    for (const [id, discord] of [
      ["cap", userId],
      ["s1", SUB],
      ["s2", NEXT],
    ]) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, id);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, '[]')",
        discord,
        id,
      );
      if (id !== "cap")
        sql.exec(
          "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES ('t1', ?, 'G', ?, 'cap', 0)",
          id,
          id === "s1" ? 1 : 2,
        );
    }
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2030-01-15', '19:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      HOUR,
      HOUR + 3600,
    );
    storage.kv.put("guild-id", guild);
    storage.kv.put("settings", {
      timeZone: "America/Los_Angeles",
      captainRoleId: "",
      alternateRoleId: "",
      team: QUIET.team,
    });
    return storage.transactionSync(() =>
      startAsk(
        sql,
        { personId: "cap", rank: () => "captain" as const },
        "g1",
        { kind: "goalie", mode: "all", personIds: ["s1", "s2"] },
        now(),
        QUIET,
      ),
    ).id;
  });
}

const press = (
  guild: string,
  askId: string,
  action: string,
  discord = SUB,
  id?: string,
) => {
  const {
    guild_id: _g,
    member: _m,
    ...rest
  } = interaction({
    type: 3,
    data: { custom_id: `tm:dm:${guild}:${askId}:${action}` },
  });
  outbound.mockImplementation(async () => Response.json({ roles: [] }));
  return workshopOf(guild)
    .handleDm({
      ...rest,
      ...(id && { id }),
      user: { id: discord, username: "Sub" },
    })
    .then((answer) => JSON.stringify(answer));
};
const stateOf = (guild: string, askId: string, person = "s1") =>
  inServer(
    guild,
    ({ sql }) =>
      sql
        .exec<{ state: string }>(
          "SELECT state FROM sub_ask_people WHERE ask_id = ? AND person_id = ?",
          askId,
          person,
        )
        .one().state,
  );
const ledgers = env as unknown as Env;
const settle = (guild: string) =>
  inServer(guild, (storage) => settleClaims(storage, ledgers));
const THEN = "you said yes to another game then";

describe("the ledger", () => {
  it("gives one hour to one of two claims made at once", async () => {
    const stub = ledger();
    const said = await Promise.all([
      stub.claim("a", HOUR, HOUR + 3600),
      stub.claim("b", HOUR + 900, HOUR + 4500),
    ]);
    expect(said.sort()).toEqual(["clash", "held"]);
    expect((await held()).claims).toHaveLength(1);
    expect(await stub.claim("c", HOUR, HOUR + 3600, true)).toBe("held");
  });

  it("treats a repeat as the same claim and ignores an unknown id", async () => {
    const stub = ledger();
    await stub.claim("a", HOUR, HOUR + 3600);
    expect(await stub.claim("a", HOUR, HOUR + 3600)).toBe("held");
    await stub.confirm("unknown", HOUR, HOUR + 60);
    await stub.release("unknown");
    expect((await held()).claims).toEqual([{ starts_at: HOUR, confirmed: 0 }]);
  });

  it("drops a claim nobody confirmed and keeps a confirmed one", async () => {
    const stub = ledger();
    await stub.claim("a", HOUR, HOUR + 3600);
    await stub.claim("b", HOUR + 7200, HOUR + 9000);
    await stub.confirm("b", HOUR + 7200, HOUR + 9000);
    await runInDurableObject(stub, (_, { storage }) => {
      storage.sql.exec("UPDATE claims SET at = at - 121");
    });
    await runDurableObjectAlarm(stub);
    expect((await held()).claims).toEqual([
      { starts_at: HOUR + 7200, confirmed: 1 },
    ]);
  });

  it("counts an ask once, stops at four and gives a withdrawn one back", async () => {
    const stub = ledger();
    for (const id of ["a", "a", "b", "c", "d"])
      expect(await stub.count(id)).toBe(true);
    expect(await stub.count("e")).toBe(false);
    await stub.uncount("d");
    expect(await stub.count("e")).toBe(true);
  });

  it("takes no hours longer than a game and no more than 50 claims", async () => {
    const stub = ledger();
    expect(await stub.claim("long", HOUR, HOUR + 240 * 60 + 1)).toBe("none");
    for (let n = 0; n < 50; n++)
      await stub.claim(`c${n}`, HOUR + n * 100, HOUR + n * 100 + 60);
    expect(await stub.claim("over", HOUR - 100, HOUR - 40)).toBe("none");
  });

  it("deletes itself wholly when nothing is left, and when it is emptied", async () => {
    const stub = ledger();
    await stub.claim("a", HOUR, HOUR + 3600);
    await stub.release("a");
    expect((await held()).tables).toBe(false);
    await stub.claim("b", HOUR, HOUR + 3600);
    await stub.count("x");
    await stub.empty();
    expect((await held()).tables).toBe(false);
  });
});

describe("two servers", () => {
  it("tells only the person, writes no answer, and takes a second press", async () => {
    allowNoControl();
    const a = await club(guildId, "Ice Owls");
    const b = await club(OTHER, "Barn Owls");
    await press(guildId, a, "sub-accept");
    await settle(guildId);
    expect((await held()).claims).toEqual([{ starts_at: HOUR, confirmed: 1 }]);
    // The ask itself went out like any other.
    expect(await stateOf(OTHER, b)).toBe("asked");

    const first = await press(
      OTHER,
      b,
      "sub-accept",
      SUB,
      "900000000000000001",
    );
    expect(first).toContain(THEN);
    expect(first).toContain("sub-decline");
    expect(first).not.toContain("Ice Owls");
    const again = await press(
      OTHER,
      b,
      "sub-accept",
      SUB,
      "900000000000000001",
    );
    expect(again).not.toBe("");
    expect(await stateOf(OTHER, b)).toBe("asked");

    await press(OTHER, b, "sub-accept");
    expect(await stateOf(OTHER, b)).toBe("accepted");
  });

  it("says the same on the web, and yes on the next try", async () => {
    allowNoControl();
    const a = await club(guildId, "Ice Owls");
    const b = await club(OTHER, "Barn Owls");
    await press(guildId, a, "sub-accept");
    const web = () =>
      workshopOf(OTHER).playerAction(
        { id: SUB, name: "Sub", roles: [], permissions: "0" },
        {
          requestId: crypto.randomUUID(),
          action: "sub-reply",
          askId: b,
          reply: "accept",
        },
      );
    expect(await web()).toMatchObject({
      error: "You said yes to another game then",
    });
    expect(await stateOf(OTHER, b)).toBe("asked");
    await web();
    expect(await stateOf(OTHER, b)).toBe("accepted");
  });

  it("moves the claim with the game and frees it when the yes is taken back", async () => {
    allowNoControl();
    const a = await club(guildId, "Ice Owls");
    await press(guildId, a, "sub-accept");
    await settle(guildId);
    await inServer(guildId, ({ sql }) => {
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ? WHERE id = 'g1'",
        HOUR + 3600,
        HOUR + 7200,
      );
    });
    await settle(guildId);
    expect((await held()).claims).toEqual([
      { starts_at: HOUR + 3600, confirmed: 1 },
    ]);
    await press(guildId, a, "sub-decline");
    await settle(guildId);
    expect((await held()).tables).toBe(false);
  });

  it("releases the claims of a server that is taken out, before its records go", async () => {
    allowNoControl();
    const a = await club(guildId, "Ice Owls");
    await press(guildId, a, "sub-accept");
    await settle(guildId);
    await workshopOf(guildId).forgetServer();
    expect((await held()).tables).toBe(false);
  });

  it("passes over a person asked four times today, and the captain reads no more than that", async () => {
    allowNoControl();
    for (const id of ["1", "2", "3", "4"]) await ledger().count(id);
    const a = await club(guildId, "Ice Owls");
    outbound.mockImplementation(async () => Response.json({ roles: [] }));
    await runInDurableObject(workshopOf(guildId), (instance) =>
      (instance as unknown as { alarm(): Promise<void> }).alarm(),
    );
    expect(await stateOf(guildId, a)).toBe("expired");
    expect(await stateOf(guildId, a, "s2")).toBe("asked");
  });

  it("makes no claim for a yes the captain passes on", async () => {
    allowNoControl();
    const a = await club(guildId, "Ice Owls");
    await inServer(guildId, (storage) =>
      storage.transactionSync(() =>
        replyAskFor(
          storage.sql,
          { personId: "cap", rank: () => "captain" as const },
          a,
          "s1",
          "accept",
          now(),
          QUIET,
        ),
      ),
    );
    await settle(guildId);
    expect(await stateOf(guildId, a)).toBe("accepted");
    expect((await held()).tables).toBe(false);
  });

  it("gives back the count of an ask withdrawn before it was sent", async () => {
    allowNoControl();
    const a = await club(guildId, "Ice Owls");
    await inServer(guildId, (storage) =>
      countAsk(storage, ledgers, `sub:${a}:${SUB}`, SUB, now()),
    );
    expect((await held()).asks).toHaveLength(1);
    await inServer(guildId, ({ sql }) => {
      sql.exec("DELETE FROM notices");
    });
    await settle(guildId);
    expect((await held()).tables).toBe(false);
  });

  it("empties every linked ledger when deletion is asked for", async () => {
    const session = await signedIn({ id: SUB });
    await env.ACCOUNTS.prepare(
      `INSERT INTO "account" (id, accountId, providerId, userId, createdAt, updatedAt) VALUES ('second', ?, 'discord', ?, 0, 0)`,
    )
      .bind(NEXT, session.accountId)
      .run();
    await ledger().claim("a", HOUR, HOUR + 3600);
    await ledger(NEXT).count("x");
    const url = publicUrl(DELETE_ACCOUNT, "https://sharpen.here");
    const res = await SELF.fetch(url, {
      method: "POST",
      redirect: "manual",
      headers: {
        Cookie: session.browser,
        Origin: new URL(url).origin,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: `csrf=${session.csrf}&confirm=delete`,
    });
    expect(res.status).toBe(303);
    expect((await held()).tables).toBe(false);
    expect((await held(NEXT)).tables).toBe(false);
  });

  it("holds the fourth ask of a day from one server, and lets another server's go", async () => {
    allowNoControl();
    outbound.mockImplementation(async () =>
      Response.json({ id: "200000000000000001", roles: [] }),
    );
    const alarm = (guild: string) =>
      runInDurableObject(workshopOf(guild), (instance) =>
        (instance as unknown as { alarm(): Promise<void> }).alarm(),
      );
    const askFor = (day: number, personIds: string[]) =>
      inServer(guildId, (storage) => {
        storage.sql.exec(
          `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
           SELECT ?, team_id, starts_at + ?, ends_at + ?, time_zone, local_date, local_time, opponent, source, status, 0, 0 FROM games WHERE id = 'g1'`,
          `g${day}`,
          day * 86_400,
          day * 86_400,
        );
        return storage.transactionSync(() =>
          startAsk(
            storage.sql,
            { personId: "cap", rank: () => "captain" as const },
            `g${day}`,
            { kind: "goalie", mode: "all", personIds },
            now(),
            QUIET,
          ),
        ).id;
      });
    await club(guildId, "Ice Owls");
    await askFor(2, ["s1"]);
    await askFor(3, ["s1"]);
    await alarm(guildId);
    expect((await held()).asks).toHaveLength(3);
    const fourth = await askFor(4, ["s1", "s2"]);
    await alarm(guildId);
    expect(await stateOf(guildId, fourth)).not.toBe("asked");
    expect((await held()).asks).toHaveLength(3);
    const other = await club(OTHER, "Barn Owls");
    await alarm(OTHER);
    expect(await stateOf(OTHER, other)).toBe("asked");
    expect((await held()).asks).toHaveLength(4);
  });

  it("releases the claims before a departed server's store is deleted", async () => {
    allowNoControl();
    const a = await club(guildId, "Ice Owls");
    await press(guildId, a, "sub-accept");
    await settle(guildId);
    expect((await held()).claims).toHaveLength(1);
    // The object ends itself once its store is gone.
    const gone = runInDurableObject(
      workshopOf(guildId),
      (instance, { storage }) => {
        const since = Date.now() - DELETE_AFTER_MS - 1000;
        storage.kv.put("absent-since", since);
        storage.kv.put("deletion-floor", since);
        storage.kv.put("deletion", { step: "store", since, next: since });
        storage.kv.delete("last-interaction");
        return (
          instance as unknown as { deleteStore(): Promise<boolean> }
        ).deleteStore();
      },
    );
    await expect(gone).rejects.toThrow("records of this server were deleted");
    expect((await held()).tables).toBe(false);
  });

  it("takes no hour for a player's own yes on their own team, and never holds it back", async () => {
    allowNoControl();
    await club(guildId, "Ice Owls");
    const role = "100000000000000301";
    await inServer(guildId, ({ sql }) => {
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
        role,
      );
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE discord_id = ?",
        JSON.stringify([role]),
        SUB,
      );
    });
    // The same hour is taken on another server.
    await ledger().claim("other", HOUR, HOUR + 3600);
    const said = await workshopOf(guildId).playerAction(
      { id: SUB, name: "Sub", roles: [role], permissions: "0" },
      {
        requestId: crypto.randomUUID(),
        action: "answer",
        gameId: "g1",
        status: "in",
      },
    );
    expect(said).not.toHaveProperty("error");
    await settle(guildId);
    const { status } = await inServer(guildId, ({ sql }) =>
      sql
        .exec<{ status: string }>(
          "SELECT status FROM availability WHERE game_id = 'g1' AND person_id = 's1'",
        )
        .one(),
    );
    expect(status).toBe("in");
    expect((await held()).claims).toHaveLength(1);
  });

  it("empties the ledger of a deleted account", async () => {
    await ledger().claim("a", HOUR, HOUR + 3600);
    await ledger(NEXT).count("x");
    await namespace().getByName("member-directory").forgetAsks([SUB, NEXT]);
    expect((await held()).tables).toBe(false);
    expect((await held(NEXT)).tables).toBe(false);
  });

  it("tells the sub alone, once a move, when the new hour clashes", async () => {
    const a = await club(guildId, "Ice Owls");
    await press(guildId, a, "sub-accept");
    await settle(guildId);
    const later = HOUR + 86_400;
    await ledger().claim("other", later, later + 3600);
    await inServer(guildId, ({ sql }) =>
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ? WHERE id = 'g1'",
        later,
        later + 3600,
      ),
    );
    outbound.mockClear();
    const sent = () =>
      outbound.mock.calls.filter(([, init]) =>
        String(init?.body).includes("You have another game then"),
      ).length;
    outbound.mockImplementation(async () =>
      Response.json({ id: "123456789012345678", roles: [] }),
    );
    const alarm = () =>
      runInDurableObject(workshopOf(guildId), (instance) => instance.alarm());
    await alarm();
    await alarm();
    expect(sent()).toBe(1);
  });

  it("releases only this server's hours for a person removed from it", async () => {
    const a = await club(guildId, "Ice Owls");
    await press(guildId, a, "sub-accept");
    await settle(guildId);
    await ledger().claim("other", HOUR + 86_400, HOUR + 90_000);
    await inServer(guildId, (storage) =>
      releasePersonClaims(storage, ledgers, SUB),
    );
    expect((await held()).claims).toMatchObject([{ starts_at: HOUR + 86_400 }]);
  });
});

describe("a ledger that does not answer", () => {
  const fake = (claim: (id: string) => Promise<string>) =>
    ({
      ASK_LEDGERS: { getByName: () => ({ claim }) },
    }) as unknown as Parameters<typeof claimYes>[1];

  it("leaves the server to decide alone, with the id stored first and nothing about the person logged", async () => {
    allowNoControl();
    const a = await club(guildId, "Ice Owls");
    const logs = [
      vi.spyOn(console, "log"),
      vi.spyOn(console, "warn"),
      vi.spyOn(console, "error"),
    ];
    let answer = (_: string) => {};
    const seen = await inServer(guildId, async (storage) => {
      const stored: unknown[] = [];
      const asking = claimYes(
        storage,
        fake((id) => {
          stored.push(
            storage.sql
              .exec("SELECT 1 FROM sub_ask_claims WHERE id = ?", id)
              .toArray().length,
          );
          return new Promise((done) => {
            answer = done;
          });
        }),
        { askId: a, discordId: SUB, press: "1", now: now() },
      );
      await vi.advanceTimersByTimeAsync(1000);
      const refused = await asking;
      // An answer that comes after the second changes nothing.
      answer("clash");
      const { state } = storage.sql
        .exec<{ state: string }>("SELECT state FROM sub_ask_claims")
        .one();
      return { refused, stored, state };
    });
    expect(seen).toEqual({ refused: false, stored: [1], state: "claiming" });
    const said = JSON.stringify(logs.map((log) => log.mock.calls));
    expect(said).not.toContain(SUB);
    expect(said).not.toContain(String(HOUR));
    for (const log of logs) log.mockRestore();
  });

  it("still gives the spot to the first yes", async () => {
    allowNoControl();
    const a = await club(guildId, "Ice Owls");
    await Promise.all([
      press(guildId, a, "sub-accept"),
      press(guildId, a, "sub-accept", NEXT),
    ]);
    const both = [await stateOf(guildId, a), await stateOf(guildId, a, "s2")];
    expect(both.filter((state) => state === "accepted")).toHaveLength(1);
  });
});

describe("who calls the ledger", () => {
  const sources = import.meta.glob("../src/**/*.{ts,tsx}", {
    query: "?raw",
    import: "default",
    eager: true,
  }) as Record<string, string>;
  const naming = (text: RegExp) =>
    Object.keys(sources)
      .filter((path) => text.test(sources[path] ?? ""))
      .sort();

  it("is one file, used by Workshop and the removal of a person, through the binding", () => {
    expect(naming(/ASK_LEDGERS/)).toEqual([
      "../src/env.ts",
      "../src/team/ask-claims.ts",
    ]);
    expect(naming(/from "[./]+(team\/)?ask-claims"/)).toEqual([
      "../src/person-removal/outside.ts",
      "../src/person-removal/store.ts",
      "../src/workshop.ts",
    ]);
    expect(sources["../src/ask-ledger.ts"]).not.toContain("fetch");
  });

  it("never from a review server", async () => {
    const ledgers = await runInDurableObject(
      env.REVIEW_WORKSHOPS.getByName("review"),
      (instance) => (instance as unknown as { ledgers: unknown }).ledgers,
    );
    expect(ledgers).toBeUndefined();
  });
});
