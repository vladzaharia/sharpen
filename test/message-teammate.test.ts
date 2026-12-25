import { runDurableObjectAlarm, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import type { PlayerProfile } from "../src/player/views";
import type { Actor } from "../src/settings";
import {
  blue,
  inServer,
  people,
  seedGameExtras,
  setupGameExtras,
} from "./game-extras-fixture";
import { guildId, namespace, workshop } from "./helpers";
import { signedIn } from "./session";
import { outbound } from "./setup";

setupGameExtras();
const { cap, player, rival } = people;

const press = async (who: Actor, person: unknown) =>
  JSON.stringify(await workshop().messageTeammate(who, { person }));
const NO = JSON.stringify({ discordId: null });
const yes = (who: Actor) => JSON.stringify({ discordId: who.id });
const page = async (who: Actor, id: string) =>
  (await workshop().player(who, "person", { id })) as PlayerProfile;
const block = async (who: Actor, person: string) => {
  const outcome = await workshop().peopleBlocks(who, {
    action: "block",
    source: "player",
    team: "t1",
    person,
    requestId: crypto.randomUUID(),
  });
  expect(outcome).not.toHaveProperty("error");
};
const profile = (who: Actor, discordMessages?: boolean) =>
  workshop().playerAction(who, {
    action: "register",
    requestId: crypto.randomUUID(),
    name: who.name,
    number: "7",
    teamId: "t1",
    customTeam: "",
    hollow: null,
    ...(discordMessages === undefined ? {} : { discordMessages }),
  });
const left = (who: Actor) =>
  inServer((sql) => {
    sql.exec(
      `INSERT INTO members (id, name, left_at) VALUES (?, 'x', 1)
       ON CONFLICT(id) DO UPDATE SET left_at = 1`,
      who.id,
    );
  });
/** More players on Blue, with ids p0, p1 and so on. */
const crowd = (count: number) =>
  inServer((sql) => {
    for (let i = 0; i < count; i++) {
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES (?, 'x', '00')",
        `p${i}`,
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        String(100000000000001000n + BigInt(i)),
        `p${i}`,
        JSON.stringify([blue]),
      );
    }
  });

describe("Message a teammate", () => {
  it("answers a teammate's Discord id, and only says yes on their page", async () => {
    expect(await press(player, "cap")).toBe(yes(cap));
    const read = await page(player, "cap");
    expect(read.messageable).toBe(true);
    expect(JSON.stringify(read)).not.toContain(cap.id);
    expect(await page(player, "player")).not.toHaveProperty("messageable");
  });

  it("gives every refusal the same answer", async () => {
    for (const person of ["player", "rival", "sub", "mgr", "absent", "", 4])
      expect(await press(player, person)).toBe(NO);
    expect(await press(rival, "cap")).toBe(NO);
  });

  it.each([
    ["the reader blocked them", () => block(player, "cap")],
    ["they blocked the reader", () => block(cap, "player")],
    ["they left the server", () => left(cap)],
    ["the reader left the server", () => left(player)],
    [
      "they switched it off",
      async () => expect(await profile(cap, false)).not.toHaveProperty("error"),
    ],
    [
      "they left the team",
      () =>
        inServer((sql) => {
          sql.exec(
            "UPDATE profiles SET roles = '[]' WHERE discord_id = ?",
            cap.id,
          );
        }),
    ],
    [
      "the team is archived",
      () =>
        inServer((sql) => {
          sql.exec("UPDATE teams SET archived_at = 1 WHERE id = 't1'");
        }),
    ],
  ])("refuses once %s, between the read and the press", async (_, change) => {
    expect((await page(player, "cap")).messageable).toBe(true);
    await change();
    expect(await press(player, "cap")).toBe(NO);
  });

  it("is on until its owner turns it off, and a save without it keeps it", async () => {
    const me = async () => (await workshop().player(cap, "me")) as never;
    expect(await me()).toMatchObject({ prefs: { discordMessages: true } });
    await profile(cap, false);
    await profile(cap);
    expect(await me()).toMatchObject({ prefs: { discordMessages: false } });
    expect(await page(player, "cap")).not.toHaveProperty("messageable");
    await profile(cap, true);
    expect(await press(player, "cap")).toBe(yes(cap));
  });

  const marks = () =>
    inServer((sql) =>
      JSON.stringify([
        ...sql.exec("SELECT * FROM message_marks").toArray(),
        ...sql.exec("SELECT * FROM message_days").toArray(),
      ]),
    );

  it("opens thirty different teammates a day, the same one once", async () => {
    await crowd(31);
    for (let i = 0; i < 30; i++) {
      expect(await press(player, `p${i}`)).not.toBe(NO);
      expect(await press(player, `p${i}`)).not.toBe(NO);
    }
    expect(await press(player, "p30")).toBe(NO);
    expect(await press(player, "p0")).not.toBe(NO);
    // Another reader has a count of their own.
    expect(await press(cap, "p30")).not.toBe(NO);
    const kept = await marks();
    expect(kept).not.toContain("p30");
    expect(kept).not.toContain("100000000000001000");
  });

  it("holds the limit for thirty-one presses at once", async () => {
    await crowd(31);
    const answers = await Promise.all(
      Array.from({ length: 31 }, (_, i) => press(player, `p${i}`)),
    );
    expect(answers.filter((answer) => answer === NO)).toHaveLength(1);
  });

  it("forgets a day's rows and its random value by the alarm once it is over", async () => {
    vi.setSystemTime(new Date("2030-01-01T20:00:00Z"));
    expect(await press(player, "cap")).toBe(yes(cap));
    expect(await marks()).toContain("2030-01-01");
    // The alarm's other work is not this test's: Discord answers it.
    outbound.mockImplementation(async (input) =>
      Response.json(
        new Request(input).url.includes("/members?")
          ? []
          : { id: "100000000000000900" },
      ),
    );
    // Midnight in the server's zone, not in UTC.
    vi.setSystemTime(new Date("2030-01-02T07:00:00Z"));
    expect(await marks()).not.toBe("[]");
    await runDurableObjectAlarm(workshop());
    vi.setSystemTime(new Date("2030-01-02T08:00:01Z"));
    await runDurableObjectAlarm(workshop());
    expect(await marks()).toBe("[]");
    outbound.mockReset();
    vi.useRealTimers();
  });

  it("answers nothing for another server's person", async () => {
    const other = "100000000000000777";
    await seedGameExtras(other);
    await inServer((sql) => {
      sql.exec("DELETE FROM profiles WHERE person_id = 'cap'");
    });
    expect(await press(player, "cap")).toBe(NO);
    expect(
      await namespace()
        .getByName(other)
        .messageTeammate(player, { person: "cap" }),
    ).toEqual({ discordId: cap.id });
  });

  it.each([
    ["mine", player, cap],
    ["theirs", cap, player],
  ])("refuses a block kept as %s two Discord ids", async (_, owner, target) => {
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO person_blocks (id, owner, target, source, blocked_at) VALUES ('b', ?, ?, 'ask', 0)",
        owner.id,
        target.id,
      );
    });
    expect(await press(player, "cap")).toBe(NO);
  });

  it("leaves the Discord id out of every read and log line", async () => {
    const lines: unknown[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const)
      vi.spyOn(console, level).mockImplementation((...args) => {
        lines.push(args);
      });
    await press(player, "cap");
    const reads = [
      await workshop().player(player, "home"),
      await workshop().player(player, "games"),
      await workshop().player(player, "game", { id: "g1" }),
      await workshop().player(player, "me"),
      await workshop().player(player, "schedule"),
      await page(player, "cap"),
      await workshop().teamSeason(player, "t1"),
      await workshop().peopleBlocks(player),
      await workshop().gamedayGame(player, "g1", null),
    ];
    expect(JSON.stringify([reads, lines])).not.toContain(cap.id);
    vi.restoreAllMocks();
  });

  it("answers over the route alike for every refusal, never stored", async () => {
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/members/${player.id}`))
        return Response.json({ roles: [blue], user: { username: "Bo" } });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "0" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      throw new Error("Unexpected network request");
    });
    const session = await signedIn({ id: player.id, name: "Bo" });
    const call = async (person: string, sent: Record<string, string> = {}) => {
      const headers: Record<string, string> = {
        Cookie: session.cookie,
        Origin: "https://sharpen.example",
        "Content-Type": "application/json",
        "X-CSRF-Token": session.csrf,
        ...sent,
      };
      for (const [name, value] of Object.entries(headers))
        if (!value) delete headers[name];
      const response = await SELF.fetch(
        `https://sharpen.example/api/player/message?guild=${guildId}`,
        { method: "POST", headers, body: JSON.stringify({ person }) },
      );
      return {
        status: response.status,
        headers: [...response.headers].filter(([name]) => name !== "date"),
        body: await response.text(),
      };
    };
    const open = await call("cap");
    expect(open.body).toBe(yes(cap));
    expect(new Headers(open.headers).get("cache-control")).toContain(
      "no-store",
    );
    for (const [sent, status] of [
      [{ Cookie: "" }, 401],
      [{ Origin: "https://elsewhere.example" }, 403],
      [{ "X-CSRF-Token": "" }, 403],
    ] as const) {
      const refused = await call("cap", sent);
      expect(refused.status).toBe(status);
      expect(refused.body).not.toContain(cap.id);
    }
    const refused = await call("rival");
    expect(refused).toMatchObject({ status: 200, body: NO });
    for (const person of ["sub", "mgr", "absent", "player", ""])
      expect(await call(person)).toEqual(refused);
    await profile(cap, false);
    expect(await call("cap")).toEqual(refused);
    await profile(cap, true);
    await block(cap, "player");
    expect(await call("cap")).toEqual(refused);
    await left(people.alt);
    expect(await call("alt")).toEqual(refused);
    await inServer((sql) => {
      sql.exec("UPDATE teams SET archived_at = 1");
    });
    expect(await call("both")).toEqual(refused);
    outbound.mockClear();
  });
});
