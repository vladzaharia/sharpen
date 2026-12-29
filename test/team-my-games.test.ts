import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Core } from "../src/core/module";
import { teamModule } from "../src/team/module";
import { CLASH, clashWith } from "../src/team/my-games";
import { planNotices, queueNudge } from "../src/team/nudges";
import {
  guildId,
  interaction,
  turnTeamsOff,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const DAY = 86400;
const role = "100000000000000031";
const otherId = "100000000000000041";
const member = {
  user: { id: userId, username: "Skater" },
  roles: [role],
  permissions: "0",
};
const other = {
  user: { id: otherId, username: "Rival" },
  roles: [role],
  permissions: "0",
};
const text = (response: unknown) => JSON.stringify(response);
const nowSeconds = () => Math.floor(Date.now() / 1000);

type Sql = SqlStorage;
const inServer = <T>(run: (core: Core, sql: Sql) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

const seed = () =>
  inServer((_, sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Purple Team')");
    for (const team of ["t1", "t2"])
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        team === "t1" ? role : "100000000000000032",
      );
    sql.exec("INSERT INTO people (id, name) VALUES ('me', 'Skater')");
    sql.exec("INSERT INTO people (id, name) VALUES ('rival', 'Rival')");
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'me', ?)",
      userId,
      JSON.stringify([role]),
    );
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'rival', ?)",
      otherId,
      JSON.stringify([role]),
    );
  }).then(() =>
    runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("guild-id", guildId);
      state.storage.kv.put("settings", {
        timeZone: "America/Los_Angeles",
        captainRoleId: "",
        alternateRoleId: "",
        team: { quietStart: "22:00", quietEnd: "08:00" },
      });
    }),
  );

let games = 0;
const game = (startsAt: number, teamId = "t1", opponent = "Wolves") =>
  inServer((_, sql) => {
    const id = `g${++games}`;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', ?, 'manual', 'scheduled', 0, 0)`,
      id,
      teamId,
      startsAt,
      startsAt + 3600,
      opponent,
    );
    return id;
  });

const click = (customId: string, who = member, id?: string) =>
  interaction({
    ...(id ? { id } : {}),
    member: who,
    type: 3,
    message: { id: "100000000000000050", flags: 64 },
    data: { custom_id: customId },
  });
/** The reply, with what was queued to be drawn and put in its place. */
const shown = async (
  i: Parameters<ReturnType<typeof workshop>["handle"]>[0],
) => {
  const reply = await workshop().handle(i);
  const queued = await inServer((_, sql) =>
    sql.exec("SELECT * FROM replies ORDER BY rowid DESC LIMIT 1").toArray(),
  );
  return JSON.stringify(reply) + queued.map((row) => row.response).join("");
};
const answers = () =>
  inServer((_, sql) =>
    sql
      .exec<{
        game_id: string;
        person_id: string;
        status: string;
        source: string;
      }>(
        "SELECT game_id, person_id, status, source FROM availability ORDER BY game_id, person_id",
      )
      .toArray(),
  );
const modalSubmit = (customId: string, values: string[], id?: string) =>
  interaction({
    ...(id ? { id } : {}),
    member,
    type: 5,
    message: { id: "100000000000000050", flags: 64 },
    data: {
      custom_id: customId,
      components: [
        { type: 18, component: { type: 3, custom_id: "games", values } },
      ],
    },
  } as never);

describe("a player's games, from a My games button", () => {
  it("shows Calendar's nights across the player's own teams, and no other team's", async () => {
    await seed();
    const g = await game(nowSeconds() + DAY);
    await game(nowSeconds() + 2 * DAY, "t2", "Seals");
    const reply = await shown(click("tm:me:-:calendar"));
    expect(reply).toContain(g);
    expect(reply).not.toContain("Seals");
    expect(reply).toContain("No reply");
    expect(reply).toContain("tm:me:-:away");
    expect(reply).toContain("tm:me:-:several");
    expect(await shown(click("tm:me:-:my-games"))).toContain("In or out?");
  });

  it("an answer on an older message turns it into Next, and a repeat writes nothing", async () => {
    await seed();
    const g = await game(nowSeconds() + DAY);
    const press = click(`tm:me:${g}:maybe`);
    const first = (await workshop().handle(press)) as unknown as {
      type: number;
    };
    expect([6, 7]).toContain(first.type);
    expect(await shown(press)).toContain("You are a maybe");
    await workshop().handle(click(`tm:me:${g}:out`));
    await workshop().handle(press);
    expect(await answers()).toEqual([
      { game_id: g, person_id: "me", status: "out", source: "card" },
    ]);
  });

  it("shows the player's published lineup spot in place of the answer word", async () => {
    await seed();
    const g = await game(nowSeconds() + DAY);
    const unplaced = await game(nowSeconds() + 2 * DAY);
    await workshop().handle(click(`tm:me:${g}:in`));
    await workshop().handle(click(`tm:me:${unplaced}:in`));
    // The first In drafted a lineup for the game; it is published here with the player in a seat.
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE rosters SET state = 'published', published_slots = ? WHERE game_id = ?",
        JSON.stringify([{ slot: "L2W1", personId: "me", rankUsed: null }]),
        g,
      ),
    );
    const reply = await shown(click("tm:me:-:my-games"));
    expect(reply).toContain("You are on Line 2");
    expect(reply).not.toContain("You are in");
  });

  it("offers a note on his own ticket, and Reminders is in Everything", async () => {
    await seed();
    const g = await game(nowSeconds() + DAY);
    await workshop().handle(click(`tm:me:${g}:maybe`));
    const reply = await shown(click("tm:me:-:my-games"));
    expect(reply).toContain("You are a maybe");
    expect(reply).not.toContain(`tm:me:${g}:next-maybe`);
    expect(reply).toContain(`tm:me:${g}:next-out`);
    expect(reply).toContain(`tm:me:${g}:note"`);
    expect(await shown(click("tm:me:-:everything"))).toContain('"reminders"');
    const modal = await shown(click("tm:me:-:reminders"));
    expect(modal).toContain("tm:me:-:reminders-submit");
  });

  it("says so when there are no games", async () => {
    await seed();
    const reply = await shown(click("tm:me:-:my-games"));
    expect(reply).toContain("No games yet");
    expect(reply).toContain("tm:me:-:sub-prefs");
  });

  it("is unreachable with teams off", async () => {
    await seed();
    await runInDurableObject(workshop(), (_, state) => {
      turnTeamsOff(state.storage);
    });
    expect(await shown(click("tm:me:-:my-games"))).toContain("Teams are off");
  });

  it("one player cannot read or change another's answers through a crafted id", async () => {
    await seed();
    const g = await game(nowSeconds() + DAY);
    await workshop().handle(click(`tm:me:${g}:in`, other));
    // A subject that names the other player, or the other's id in a DM id, is no game.
    for (const id of ["tm:me:rival:out", `tm:me:${otherId}:out`])
      await workshop()
        .handle(click(id))
        .catch(() => undefined);
    const mine = await shown(click("tm:me:-:my-games"));
    // The view asks the caller, whose own answer is still open.
    expect(mine).toContain("In or out?");
    expect(await answers()).toEqual([
      { game_id: g, person_id: "rival", status: "in", source: "card" },
    ]);
    // The caller's answer lands on the caller, never on the other player.
    await workshop().handle(click(`tm:me:${g}:out`));
    expect(await answers()).toEqual([
      { game_id: g, person_id: "me", status: "out", source: "card" },
      { game_id: g, person_id: "rival", status: "in", source: "card" },
    ]);
  });

  it("shows the clash line within three hours and not at the boundary", async () => {
    await seed();
    const base = nowSeconds() + DAY;
    const one = await game(base);
    const close = await game(base + CLASH - 1, "t1", "Wolves");
    const edge = await game(base + CLASH + 1 + DAY, "t1", "Northshore");
    await workshop().handle(click(`tm:me:${one}:in`));
    const reply = await shown(click(`tm:me:${close}:maybe`));
    expect(reply).toContain("Same day");
    expect(reply).toContain("Blue Team vs Wolves");
    await inServer((_, sql) => {
      const now = nowSeconds();
      expect(
        clashWith(sql, "me", { id: close, starts_at: base + CLASH - 1 }, now)
          ?.id,
      ).toBe(one);
      // Exactly three hours apart is not a clash; neither is a game a day later.
      expect(
        clashWith(sql, "me", { id: "x", starts_at: base + CLASH }, now),
      ).toBeUndefined();
      expect(
        clashWith(
          sql,
          "me",
          { id: edge, starts_at: base + CLASH + 1 + DAY },
          now,
        ),
      ).toBeUndefined();
      expect(
        clashWith(sql, "me", { id: "x", starts_at: base - CLASH + 1 }, now)?.id,
      ).toBe(one);
    });
    // Out of the first game removes the clash.
    await workshop().handle(click(`tm:me:${one}:out`));
    expect(await shown(click("tm:me:-:my-games"))).not.toContain("Same day");
  });
});

describe("Skip games", () => {
  it("opens a select of the next games, with the team's name and a plural-safe time", async () => {
    await seed();
    const g = await game(nowSeconds() + DAY);
    const modal = text(await workshop().handle(click("tm:me:-:games")));
    expect(modal).toContain("Skip games");
    expect(modal).toContain(g);
    expect(modal).toContain("tm:me:-:away-submit");
  });

  it("marks the games Out as away answers and suppresses their nudges", async () => {
    await seed();
    const base = nowSeconds() + 2 * DAY;
    const a = await game(base);
    // Hours apart: one message stands as the reminder of each.
    const b = await game(base + 3600);
    const kept = await game(base + 2 * 3600);
    const reply = (await workshop().handle(
      modalSubmit("tm:me:-:away-submit", [a, b]),
    )) as unknown as { type: number };
    expect(reply.type).toBe(7);
    expect(await answers()).toEqual([
      { game_id: a, person_id: "me", status: "out", source: "away" },
      { game_id: b, person_id: "me", status: "out", source: "away" },
    ]);
    // The nudge for the skipped game goes to the other player only. It asks them about the kept game too, so only this player is left to ask about it.
    await inServer((core) => {
      const now = nowSeconds();
      expect(queueNudge(core, a, "auto", undefined, now).queued).toBe(1);
      expect(queueNudge(core, kept, "auto", undefined, now).queued).toBe(1);
    });
    const ids = await inServer((_, sql) =>
      sql
        .exec<{ id: string }>("SELECT id FROM notices ORDER BY id")
        .toArray()
        .map((r) => r.id),
    );
    expect(
      ids
        .filter((id) => id.includes(`game:${a}:`))
        .every((id) => id.endsWith(otherId)),
    ).toBe(true);
    // A nudge that was queued before the skip is dropped when it is about to go out.
    await inServer((core, sql) => {
      sql.exec("DELETE FROM notices");
      sql.exec("DELETE FROM nudges");
      sql.exec("DELETE FROM availability WHERE game_id = ?", b);
      queueNudge(core, b, "auto", undefined, nowSeconds());
      expect(
        sql.exec("SELECT 1 FROM notices WHERE user_id = ?", userId).toArray(),
      ).toHaveLength(1);
    });
    // That one message asks about the kept game too: it has nothing to say once both are skipped.
    await workshop().handle(modalSubmit("tm:me:-:away-submit", [b, kept]));
    const left = await inServer((_, sql) =>
      sql
        .exec<{ id: string }>(
          "SELECT id FROM notices WHERE user_id = ?",
          userId,
        )
        .toArray()
        .map((r) => r.id),
    );
    const { noticeReady } = await import("../src/team/nudges");
    await inServer((core) => {
      for (const id of left) expect(noticeReady(core, id)).toBe("drop");
    });
    await inServer((core) => planNotices(core, nowSeconds()));
  });

  it("a redelivered submit replays and writes nothing more", async () => {
    await seed();
    const a = await game(nowSeconds() + DAY);
    const press = modalSubmit("tm:me:-:away-submit", [a], "100000000000000077");
    const one = text(await workshop().handle(press));
    await workshop().handle(click(`tm:me:${a}:in`));
    expect(one).toContain("1 night before");
    await workshop().handle(press);
    expect(await answers()).toEqual([
      { game_id: a, person_id: "me", status: "in", source: "card" },
    ]);
  });

  it("skips only the caller's own games: another team's or a missing game is refused", async () => {
    await seed();
    const purple = await game(nowSeconds() + DAY, "t2");
    const reply = text(
      await workshop().handle(
        modalSubmit("tm:me:-:away-submit", [purple, "nope"]),
      ),
    );
    expect(reply).toContain("Game not found");
    expect(await answers()).toEqual([]);
  });

  it("survives a restart: the skip stays and later nudges stay away", async () => {
    await seed();
    const a = await game(nowSeconds() + DAY);
    await workshop().handle(modalSubmit("tm:me:-:away-submit", [a]));
    const { evictDurableObject } = await import("cloudflare:test");
    await evictDurableObject(workshop());
    expect(await answers()).toEqual([
      { game_id: a, person_id: "me", status: "out", source: "away" },
    ]);
    expect(await shown(click("tm:me:-:my-games"))).toContain("You are out");
  });
});

describe("Test DM and the profile", () => {
  const blockedAt = () =>
    inServer(
      (_, sql) =>
        sql
          .exec<{ blocked_at: number | null }>(
            "SELECT blocked_at FROM dm_channels WHERE user_id = ?",
            userId,
          )
          .toArray()[0]?.blocked_at,
    );
  const block = () =>
    inServer((_, sql) =>
      sql.exec(
        "INSERT INTO dm_channels (user_id, blocked_at, checked_at) VALUES (?, 5, 5) ON CONFLICT(user_id) DO UPDATE SET blocked_at = 5",
        userId,
      ),
    );
  const profile = () => interaction({ member, data: { name: "profile" } });

  it("the profile shows the blocked line and Test DM only while DMs are blocked", async () => {
    await seed();
    await game(nowSeconds() + DAY);
    const clear = text(await workshop().handle(profile()));
    expect(clear).not.toContain("DMs blocked");
    expect(clear).not.toContain("tm:me:-:testdm");
    await block();
    const blocked = text(await workshop().handle(profile()));
    expect(blocked).toContain("DMs blocked");
    expect(blocked).toContain("tm:me:-:testdm");
  });

  it("sends one Test DM per press and clears the blocked mark only when Discord accepts it", async () => {
    await seed();
    await block();
    vi.setSystemTime(new Date("2030-01-01T17:00:00Z"));
    const press = click("tm:me:-:testdm");
    const first = text(await workshop().handle(press));
    expect(first).toContain("A test message is on its way to you");
    expect(await blockedAt()).toBe(5);
    const ids = () =>
      inServer((_, sql) =>
        sql
          .exec<{ id: string }>("SELECT id FROM notices")
          .toArray()
          .map((r) => r.id),
      );
    expect(await ids()).toEqual([`test:${userId}`]);
    expect(text(await workshop().handle(press))).toBe(first);
    expect(await blockedAt()).toBe(5);
    expect(await ids()).toEqual([`test:${userId}`]);

    const deliver = async (refused: boolean) => {
      outbound.mockClear();
      outbound.mockImplementation(async (url) =>
        refused && String(url).endsWith("/messages")
          ? Response.json({}, { status: 403 })
          : Response.json({ id: "100000000000000090" }),
      );
      await runDurableObjectAlarm(workshop());
      const sent = outbound.mock.calls.filter(([url]) =>
        String(url).endsWith("/messages"),
      );
      expect(sent).toHaveLength(1);
      expect(sent[0]?.[1]?.body).toContain(`tm:dm:${guildId}:-:my-games`);
    };
    await deliver(true);
    const refusedAt = await blockedAt();
    expect(refusedAt).toBe(Date.now());
    expect(await ids()).toEqual([]);

    vi.setSystemTime(new Date("2030-01-01T17:01:00Z"));
    expect(text(await workshop().handle(click("tm:me:-:testdm")))).toContain(
      "A test message is on its way to you",
    );
    expect(await blockedAt()).toBe(refusedAt);
    await deliver(false);
    expect(await blockedAt()).toBeNull();
    expect(await ids()).toEqual([]);
  });

  it("Test DM refuses a second press within a minute and allows one after", async () => {
    await seed();
    vi.setSystemTime(new Date("2030-01-01T17:00:00Z"));
    try {
      const press = async (id: string) =>
        text(await workshop().handle(click("tm:me:-:testdm", member, id)));
      expect(await press("100000000000000088")).toContain(
        "A test message is on its way to you",
      );
      vi.setSystemTime(new Date("2030-01-01T17:00:20Z"));
      expect(await press("100000000000000089")).toContain(
        "Try again in 40 seconds",
      );
      // A replayed interaction id answers as it did, not as a second press.
      expect(await press("100000000000000088")).toContain(
        "A test message is on its way to you",
      );
      vi.setSystemTime(new Date("2030-01-01T17:01:00Z"));
      expect(await press("100000000000000090")).toContain(
        "A test message is on its way to you",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("a DM My games press answers with its own message and leaves the nudge alone", async () => {
    await seed();
    const g = await game(nowSeconds() + DAY);
    outbound.mockImplementation(async () => Response.json({ roles: [role] }));
    const queued = () =>
      inServer((_, sql) =>
        sql.exec("SELECT * FROM replies ORDER BY rowid DESC LIMIT 1").toArray(),
      );
    const dm = (custom_id: string) => {
      const {
        guild_id: _g,
        member: _m,
        ...rest
      } = interaction({ type: 3, data: { custom_id } });
      return { ...rest, user: { id: userId, username: "Skater" } };
    };
    const own = (custom_id: string) => ({
      ...dm(custom_id),
      message: { id: "100000000000000050", flags: 64 },
    });
    const open = (await workshop().handleDm(
      dm(`tm:dm:${guildId}:-:my-games`),
      "https://sharpen.example",
    )) as unknown as { type: number };
    expect([4, 5, 6]).toContain(open.type);
    expect(JSON.stringify([open, await queued()])).toContain(
      `tm:dm:${guildId}:mg:${g}:next-in`,
    );
    const answered = (await workshop().handleDm(
      own(`tm:dm:${guildId}:mg:${g}:in`),
      "https://sharpen.example",
    )) as unknown as { type: number };
    expect([6, 7]).toContain(answered.type);
    expect(JSON.stringify([answered, await queued()])).toContain("You are in");
    expect(JSON.stringify([answered, await queued()])).toContain(
      `tm:dm:${guildId}:mg:${g}:note`,
    );
    expect(await answers()).toEqual([
      { game_id: g, person_id: "me", status: "in", source: "dm" },
    ]);
  });
});

describe("/api/team/me", () => {
  it("returns only the caller's own teams, games and answers", async () => {
    await seed();
    const mine = await game(nowSeconds() + DAY);
    await game(nowSeconds() + DAY, "t2", "Pucks");
    await workshop().handle(click(`tm:me:${mine}:in`));
    await workshop().handle(click(`tm:me:${mine}:in`, other));
    const actor = { id: userId, roles: [role], name: "Skater" } as never;
    const view = (await workshop().teamMe(actor)) as {
      teams: { id: string }[];
      games: { id: string; answer: { status: string } | null }[];
      dmBlocked: boolean;
    };
    expect(view.teams.map((t) => t.id)).toEqual(["t1"]);
    expect(view.games.map((g) => g.id)).toEqual([mine]);
    expect(view.games[0]?.answer?.status).toBe("in");
    expect(view.dmBlocked).toBe(false);
    expect(JSON.stringify(view)).not.toContain("rival");
    expect(JSON.stringify(view)).not.toContain("Rival");
    const stranger = {
      id: "100000000000000099",
      roles: [],
      name: "Nobody",
    } as never;
    expect(await workshop().teamMe(stranger)).toMatchObject({
      teams: [],
      games: [],
    });
  });
});
