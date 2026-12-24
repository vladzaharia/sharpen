import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CA_ONLY, SPOT_TAKEN, WRITE_REFUSAL } from "../src/copy";
import type { Core } from "../src/core/module";
import type { Message } from "../src/protocol";
import type { Actor } from "../src/settings";
import { teamModule } from "../src/team/module";
import { setSubWindow } from "../src/team/player-prefs";
import { recordSubAskSent, replyAskFor } from "../src/team/sub-asks";
import {
  askMessage,
  localWhen,
  subNoticeReady,
} from "../src/team/subs-discord";
import { expectRich } from "./discord-expect";
import {
  channelId,
  guildId,
  interaction,
  nextId,
  userId,
  workshop,
} from "./helpers";
import { allowNoControl, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const playerId = "100000000000000005";
const captain: Actor = {
  id: userId,
  name: "Skater",
  roles: [teamRole, captainRole],
  permissions: "0",
};
const player: Actor = {
  id: playerId,
  name: "Rookie",
  roles: [teamRole],
  permissions: "0",
};
const SUBS = [
  { id: "s1", discord: "100000000000000051" },
  { id: "s2", discord: "100000000000000052" },
  { id: "s3", discord: "100000000000000053" },
] as const;
const text = (response: unknown) => JSON.stringify(response);
const nowSeconds = () => Math.floor(Date.now() / 1000);
const inServer = <T>(run: (sql: SqlStorage, core: Core) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, { storage: state.storage } as Core),
  );

/** Blue Team with a Captain and a player, three outside players on its sub list, and a game in three days. */
async function seed() {
  await inServer((sql, core) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    for (const [id, discord, roles] of [
      ["cap", userId, [teamRole, captainRole]],
      ["pl", playerId, [teamRole]],
      ...SUBS.map((s) => [s.id, s.discord, []] as const),
    ] as const) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, id);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discord,
        id,
        JSON.stringify(roles),
      );
    }
    for (const [seq, s] of SUBS.entries())
      sql.exec(
        "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES ('t1', ?, 'W', ?, 'cap', 0)",
        s.id,
        seq + 1,
      );
    const startsAt = nowSeconds() + 3 * 86400;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2030-01-15', '19:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      startsAt,
      startsAt + 3600,
    );
    core.storage.kv.put("guild-id", guildId);
    core.storage.kv.put("settings", {
      timeZone: "America/Los_Angeles",
      captainRoleId: captainRole,
      alternateRoleId: "",
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
  });
}

const member = (who: Actor) => ({
  user: { id: who.id, username: who.name },
  roles: who.roles,
  permissions: who.permissions,
});
const click = (customId: string, who: Actor = captain, values?: string[]) =>
  interaction({
    member: member(who),
    channel_id: channelId,
    type: 3,
    message: { id: "100000000000000050", flags: 64 },
    data: { custom_id: customId, ...(values ? { values } : {}) },
  });
const send = (request: ReturnType<typeof interaction>) =>
  workshop().handle(request);
const asks = () =>
  inServer((sql) =>
    sql
      .exec<{ id: string; state: string }>("SELECT id, state FROM sub_asks")
      .toArray(),
  );
const seats = () =>
  inServer((sql) =>
    sql
      .exec<{
        person_id: string;
        guest: number;
        version: number;
      }>(
        "SELECT person_id, guest, version FROM availability WHERE game_id = 'g1' AND status = 'in'",
      )
      .toArray(),
  );

/** The DM's buttons, as the sub sees them once the engine's notice is made ready. */
async function dmFor(discord: string) {
  return inServer((sql, core) => {
    const id = sql
      .exec<{ id: string }>("SELECT id FROM notices WHERE user_id = ?", discord)
      .toArray()[0]?.id;
    if (!id) return undefined;
    const ready = subNoticeReady(core, id);
    const message = sql
      .exec<{ message: string }>("SELECT message FROM notices WHERE id = ?", id)
      .toArray()[0]?.message;
    return { id, ready, message: message ?? "" };
  });
}

const press = (
  action: string,
  askId: string,
  discord: string,
  id = nextId(),
) => {
  const {
    guild_id: _g,
    member: _m,
    ...rest
  } = interaction({
    id,
    type: 3,
    data: { custom_id: `tm:dm:${guildId}:${askId}:${action}` },
  });
  return { ...rest, user: { id: discord, username: "Sub" } };
};
const asDm = (discord: string) => {
  outbound.mockImplementation(async () => Response.json({ roles: [] }));
  return discord;
};
const dm = (action: string, askId: string, discord: string, id?: string) =>
  workshop().handleDm(press(action, askId, asDm(discord), id));

async function started(mode: "ask-all" | "ask-order" = "ask-all") {
  allowNoControl();
  await seed();
  await send(click(`tm:game:g1:${mode}:w`));
  const [ask] = await asks();
  return ask?.id ?? "";
}

describe("Find sub", () => {
  it("shows the current deadline and asks only the available subs, without accepting for them", async () => {
    allowNoControl();
    await seed();
    const now = nowSeconds();
    const until = now + 4 * 3600;
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ? WHERE id = 'g1'",
        now + 3600,
        now + 7200,
      );
      setSubWindow(sql, "s2", now, { until, expectedVersion: 0 });
    });
    const open = text(await send(click("tm:game:g1:find-sub")));
    expect(open).toContain(`Available until <t:${until}:t>`);
    expect(open).toContain("tm:game:g1:ask-available:s");
    expect(await asks()).toEqual([]);
    const request = click("tm:game:g1:ask-available:s");
    await send(request);
    await send(request);
    expect(await asks()).toHaveLength(1);
    expect(await dmFor(SUBS[0].discord)).toBeUndefined();
    expect((await dmFor(SUBS[1].discord))?.ready).toBe("send");
    expect(await dmFor(SUBS[2].discord)).toBeUndefined();
  });

  it("lists who can be asked, in a Components V2 message with its controls", async () => {
    await seed();
    const reply = (await send(click("tm:game:g1:find-sub"))) as unknown as {
      data: Message;
    };
    expectRich(reply.data);
    const shown = text(reply);
    expect(shown).toContain("Find sub");
    for (const s of SUBS) expect(shown).toContain(s.id);
    expect(shown).toContain("tm:game:g1:ask-all:s");
    expect(shown).toContain("tm:game:g1:ask-order:s");
    expect(shown).toContain("tm:game:g1:sub-list");
  });

  it("says Out for a sub with time away", async () => {
    await seed();
    await runInDurableObject(workshop(), async (_, state) => {
      state.storage.sql.exec(
        "INSERT INTO time_away (id, person_id, first_day, last_day, starts_at, ends_at, at) VALUES ('a1', ?, '', '', 0, 9999999999, 0)",
        SUBS[0].id,
      );
    });
    const shown = text(await send(click("tm:game:g1:find-sub")));
    expect(shown).toContain("Out");
    expect(shown).not.toContain("Away");
  });

  it("Find goalie has no position select", async () => {
    await seed();
    const reply = await send(click("tm:game:g1:find-goalie"));
    expect(text(reply)).toContain("Find goalie");
    expect(text(reply)).toContain("tm:game:g1:ask-all:g");
    expect(text(reply)).not.toContain("tm:game:g1:find-sub");
  });

  it("a Captain sees Find sub, Find goalie and Sub list on the game's Game tab, a player does not", async () => {
    allowNoControl();
    await seed();
    const mine = text(await send(click("tm:game:g1:game")));
    for (const action of ["find-sub", "find-goalie", "sub-list"])
      expect(mine).toContain(`tm:game:g1:${action}`);
    const theirs = text(await send(click("tm:game:g1:game", player)));
    expect(theirs).not.toContain("find-sub");
    const answers = text(await send(click("tm:game:g1:answers")));
    expect(answers).not.toContain("find-sub");
  });

  it("a player cannot start an ask", async () => {
    await seed();
    for (const id of [
      "find-sub",
      "ask-all:w",
      "ask-available:w",
      "ask-order:w",
      "sub-list",
      "sub-add:w",
    ]) {
      const refused = await send(click(`tm:game:g1:${id}`, player));
      expect(text(refused)).toContain(WRITE_REFUSAL.replace(/\.$/, ""));
      expectRich((refused as unknown as { data: Message }).data);
      expect(
        ((refused as unknown as { data: Message }).data.flags ?? 0) & 64,
      ).toBe(64);
    }
    expect(await asks()).toEqual([]);
  });

  it("Ask all queues one DM per sub", async () => {
    allowNoControl();
    await seed();
    await send(click("tm:game:g1:ask-all:w"));
    const all = await inServer((sql) =>
      sql.exec("SELECT id FROM notices WHERE id LIKE 'sub:%'").toArray(),
    );
    expect(all).toHaveLength(3);
  });

  it("the DM asks for the spot with I'm in and Can't", async () => {
    const askId = await started();
    const dmMessage = await dmFor(SUBS[0].discord);
    expect(dmMessage?.ready).toBe("send");
    const shown = dmMessage?.message ?? "";
    expect(shown).toMatch(/Wing for Blue Team, \w{3} \d{1,2}:\d{2} [AP]M\?/);
    expect(shown).toContain("I'm in");
    expect(shown).toContain("Can't");
    expect(shown).toContain(`tm:dm:${guildId}:${askId}:sub-accept`);
    expect(shown).toContain(`tm:dm:${guildId}:${askId}:sub-decline`);
    expect(shown).toContain(`tm:dm:${guildId}:${askId}:sub-block`);
    expectRich(JSON.parse(shown));
  });

  it("a private block retires this turn, advances to the next sub and only its owner can undo", async () => {
    const askId = await started("ask-order");
    const first = SUBS[0].discord;
    const second = SUBS[1].discord;
    const before = await dmFor(first);
    expect(before?.ready).toBe("send");
    expect(text(await dm("sub-block", askId, second))).not.toContain(
      "Sender blocked",
    );
    const request = nextId();
    const result = await dm("sub-block", askId, first, request);
    expect(result).toMatchObject({ type: 7 });
    expect(text(result)).toContain("Sender blocked");
    expect(text(result)).not.toContain(userId);
    expect(await dm("sub-block", askId, first, request)).toEqual(result);
    const id = text(result).match(/:([a-f0-9-]+):sub-unblock/)?.[1] ?? "";
    expect(id).toHaveLength(36);
    expect(await dmFor(first)).toBeUndefined();
    expect(await dmFor(second)).toMatchObject({ ready: "send" });
    expect(
      await inServer((_, core) => subNoticeReady(core, before?.id ?? "")),
    ).toBe("drop");
    expect(text(await dm("sub-accept", askId, first))).not.toContain(
      "You're in",
    );
    expect(text(await dm("sub-unblock", id, second))).not.toContain(
      "Sender unblocked",
    );
    expect(text(await dm("sub-unblock", id, first))).toContain(
      "Sender unblocked",
    );
    expect(text(await dm("sub-accept", askId, first))).not.toContain(
      "You're in",
    );
    expect(text(await dm("sub-accept", askId, second))).toContain("You're in");
    expect(await seats()).toMatchObject([{ person_id: "s2" }]);
  });

  it("keeps an accepted seat when blocking from the other app", async () => {
    const askId = await started();
    await dm("sub-accept", askId, SUBS[0].discord);
    const sub = { ...player, id: SUBS[0].discord, roles: [] };
    const choice = {
      action: "block",
      source: "ask",
      askId,
      requestId: crypto.randomUUID(),
    };
    expect(await workshop().peopleBlocks(player, choice)).toHaveProperty(
      "error",
    );
    expect(await workshop().peopleBlocks(sub, choice)).toMatchObject({
      result: { players: [], blocked: [{ name: "Sub request sender" }] },
    });
    expect(await seats()).toMatchObject([{ person_id: "s1" }]);
    expect(text(await dm("sub-accept", askId, sub.id))).toContain("You're in");
  });

  it("two taps of Ask all with the same delivery start one ask", async () => {
    allowNoControl();
    await seed();
    const request = click("tm:game:g1:ask-all:w");
    await send(request);
    await send(request);
    expect(await asks()).toHaveLength(1);
  });

  it("a waitlisted team member is not listed or asked, and Ask all asks only subs, once", async () => {
    allowNoControl();
    await seed();
    await inServer((sql) => {
      sql.exec("UPDATE people SET name = 'Waitlisted Pat' WHERE id = 'pl'");
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at, wait_seq) VALUES ('g1', 'pl', 'in', 'card', 'pl', 0, 0, 1)",
      );
    });
    const panel = text(await send(click("tm:game:g1:find-sub")));
    expect(panel).not.toContain("Waitlisted Pat");
    for (const s of SUBS) expect(panel).toContain(s.id);
    const request = click("tm:game:g1:ask-all:s");
    const reply = text(await send(request));
    await send(request);
    expect(reply).not.toContain("on this team");
    expect(await asks()).toHaveLength(1);
    const asked = await inServer((sql) =>
      sql
        .exec<{ person_id: string }>("SELECT person_id FROM sub_ask_people")
        .toArray()
        .map((row) => row.person_id),
    );
    expect(asked).not.toContain("pl");
    expect(asked.length).toBeGreaterThan(0);
  });

  it("nobody is asked twice for a game", async () => {
    await started();
    await send(click("tm:game:g1:find-goalie"));
    const panel = text(await send(click("tm:game:g1:find-sub")));
    expect(panel).toContain("Nobody to ask");
  });
});

describe("one name for how an ask ended", () => {
  it.each([
    ["filled", "The spot is filled"],
    ["stopped", "Ask stopped"],
    ["ended", "Ask expired"],
  ])("the Captain's panel says %s as '%s'", async (state, word) => {
    await started();
    await inServer((sql) => sql.exec("UPDATE sub_asks SET state = ?", state));
    const panel = text(await send(click("tm:game:g1:find-sub")));
    expect(panel).toContain(word);
    expect(panel).not.toMatch(/Spot filled|Stopped|No answer\b/);
  });
});

describe("the sub-ask DM", () => {
  it("reads the spot, the team and the game's local day and time", () => {
    // 2030-01-12 05:00 UTC is Fri 9:00 PM in Los Angeles.
    const startsAt = Date.UTC(2030, 0, 12, 5) / 1000;
    expect(localWhen(startsAt, "America/Los_Angeles")).toBe("Fri 9:00 PM");
    const message = askMessage(guildId, "a1", {
      starts_at: startsAt,
      zone: "America/Los_Angeles",
      state: "asking",
      team: "Ice Owls",
      kind: "skater",
      position: "W",
    });
    expect(JSON.stringify(message)).toContain(
      "Wing for Ice Owls, Fri 9:00 PM?",
    );
    expect(
      localWhen(Date.UTC(2030, 0, 12, 20, 5) / 1000, "America/Los_Angeles"),
    ).toBe("Sat 12:05 PM");
    expectRich(message);
  });

  it("a tap after the ask expired edits the DM to its outcome, with no buttons", async () => {
    const askId = await started();
    await inServer((sql) =>
      sql.exec("UPDATE sub_asks SET state = 'ended' WHERE id = ?", askId),
    );
    const late = await dm("sub-accept", askId, SUBS[0].discord);
    expect((late as unknown as { type: number }).type).toBe(7);
    expect(text(late)).toContain("Ask expired");
    expect(text(late)).not.toContain("sub-accept");
    expect(await seats()).toEqual([]);
  });

  it("two taps on I'm in seat one sub", async () => {
    const askId = await started();
    const one = (await dm("sub-accept", askId, SUBS[0].discord)) as unknown as {
      type: number;
    };
    expect(one.type).toBe(7);
    expect(text(one)).toContain("You're in");
    await dm("sub-accept", askId, SUBS[0].discord);
    expect(await seats()).toEqual([
      { person_id: "s1", guest: 1, version: expect.any(Number) },
    ]);
    const late = await dm("sub-accept", askId, SUBS[1].discord);
    expect(text(late)).toContain(SPOT_TAKEN);
    expect(text(late)).not.toContain("sub-accept");
    expect((await seats()).map((row) => row.person_id)).toEqual(["s1"]);
  });

  it("two subs tapping I'm in together: one is subbing, the other's DM says Spot taken", async () => {
    const askId = await started();
    const [a, b] = await Promise.all([
      dm("sub-accept", askId, SUBS[0].discord),
      dm("sub-accept", askId, SUBS[1].discord),
    ]);
    const shown = [text(a), text(b)];
    expect(shown.filter((t) => t.includes("You're in"))).toHaveLength(1);
    expect(shown.filter((t) => t.includes(SPOT_TAKEN))).toHaveLength(1);
    expect(await seats()).toHaveLength(1);
  });

  it("a sub says Still in after the game's date changed, once, and may still say Can't", async () => {
    const ask = await started();
    await dm("sub-accept", ask, SUBS[0].discord);
    await inServer((sql) => sql.exec("UPDATE availability SET reconfirm = 1"));
    const mine = () =>
      inServer((sql) =>
        sql
          .exec<{ status: string; reconfirm: number; version: number }>(
            "SELECT status, reconfirm, version FROM availability WHERE person_id = 's1'",
          )
          .one(),
      );
    const before = await mine();
    const [first] = await Promise.all([
      dm("sub-accept", ask, SUBS[0].discord),
      dm("sub-accept", ask, SUBS[0].discord),
    ]);
    expect(text(first)).toContain("You're in");
    expect(await mine()).toEqual({
      status: "in",
      reconfirm: 0,
      version: before.version + 1,
    });
    expect(text(await dm("sub-decline", ask, SUBS[0].discord))).toContain(
      "You're out",
    );
    expect(await mine()).toMatchObject({ status: "out", reconfirm: 0 });
  });

  it("the same delivery twice is answered once", async () => {
    const askId = await started();
    const id = nextId();
    await dm("sub-accept", askId, SUBS[0].discord, id);
    const before = await seats();
    await dm("sub-accept", askId, SUBS[0].discord, id);
    expect(await seats()).toEqual(before);
  });

  it("declined then tapped I'm in stays passed", async () => {
    const askId = await started();
    expect(text(await dm("sub-decline", askId, SUBS[0].discord))).toContain(
      "Passed",
    );
    const again = await dm("sub-accept", askId, SUBS[0].discord);
    expect(text(again)).toContain("Passed");
    expect(await seats()).toEqual([]);
  });

  it("a tap after the ask stopped edits the DM to closed, with no buttons", async () => {
    const askId = await started();
    await send(click(`tm:game:g1:stop-asking:${askId}`));
    const late = (await dm(
      "sub-accept",
      askId,
      SUBS[0].discord,
    )) as unknown as {
      type: number;
    };
    expect(late.type).toBe(7);
    expect(text(late)).not.toContain("sub-accept");
    expect(text(late)).not.toContain("sub-decline");
    expect(await seats()).toEqual([]);
    expect((await dmFor(SUBS[1].discord))?.ready ?? "drop").toBe("drop");
  });

  it("a tap on an ask that is not theirs edits the DM to closed", async () => {
    const askId = await started();
    const stranger = await dm("sub-accept", askId, "100000000000000077");
    expect(text(stranger)).toContain("Ask closed");
    expect(await seats()).toEqual([]);
  });

  it("someone with sub requests off is never asked", async () => {
    allowNoControl();
    await seed();
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO player_prefs (person_id, sub_requests) VALUES ('s1', 'off')",
      ),
    );
    const panel = text(await send(click("tm:game:g1:find-sub")));
    expect(panel).toContain("Sub requests off");
    await send(click("tm:game:g1:ask-all:w"));
    expect(await dmFor(SUBS[0].discord)).toBeUndefined();
    expect((await dmFor(SUBS[1].discord))?.ready).toBe("send");
  });
});

describe("the sub list", () => {
  const order = () =>
    inServer((sql) =>
      sql
        .exec<{ person_id: string; position: string }>(
          "SELECT person_id, position FROM team_subs WHERE team_id = 't1' ORDER BY seq",
        )
        .toArray()
        .map((row) => `${row.person_id}:${row.position}`),
    );

  it("opens as a Components V2 message with the list in order", async () => {
    await seed();
    const reply = (await send(click("tm:game:g1:sub-list"))) as unknown as {
      data: Message;
    };
    expectRich(reply.data);
    const shown = text(reply);
    expect(shown.indexOf("s1")).toBeLessThan(shown.indexOf("s2"));
    expect(shown).toContain("tm:game:g1:sub-add:w");
  });

  it("sub list save keeps order and refuses a non-Captain", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('s4', 's4')");
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000054', 's4', '[]')",
      );
    });
    expect(await order()).toEqual(["s1:W", "s2:W", "s3:W"]);
    await send(click("tm:game:g1:sub-add:d", captain, ["100000000000000054"]));
    expect(await order()).toEqual(["s1:W", "s2:W", "s3:W", "s4:D"]);
    await send(click("tm:game:g1:sub-down:s1"));
    expect(await order()).toEqual(["s2:W", "s1:W", "s3:W", "s4:D"]);
    await send(click("tm:game:g1:sub-up:s3"));
    expect(await order()).toEqual(["s2:W", "s3:W", "s1:W", "s4:D"]);
    await send(click("tm:game:g1:sub-remove:s2"));
    expect(await order()).toEqual(["s3:W", "s1:W", "s4:D"]);
    const refused = await send(click("tm:game:g1:sub-remove:s3", player));
    expect(text(refused)).toContain(WRITE_REFUSAL.replace(/\.$/, ""));
    expect(CA_ONLY).toBeTruthy();
    expect(await order()).toEqual(["s3:W", "s1:W", "s4:D"]);
  });

  it("an add and a remove in Discord bump the version, so a stale Game Day move conflicts", async () => {
    await seed();
    const version = () =>
      inServer(
        (sql) =>
          sql
            .exec<{ version: number }>(
              "SELECT COALESCE(MAX(version), 0) AS version FROM team_sub_lists WHERE team_id = 't1'",
            )
            .one().version,
      );
    const move = (expectedVersion: number) =>
      workshop().gamedaySubAction(captain, {
        requestId: crypto.randomUUID(),
        team: "t1",
        action: "move",
        personId: "s3",
        position: "W",
        to: 1,
        expectedVersion,
      }) as Promise<{ result?: { conflict?: unknown } }>;
    await inServer((sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('s4', 's4')");
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000054', 's4', '[]')",
      );
    });
    const seen = await version();
    await send(click("tm:game:g1:sub-add:d", captain, ["100000000000000054"]));
    expect(await version()).toBe(seen + 1);
    expect((await move(seen)).result?.conflict).toBeTruthy();
    expect(await order()).toEqual(["s1:W", "s2:W", "s3:W", "s4:D"]);
    await send(click("tm:game:g1:sub-remove:s4"));
    expect(await version()).toBe(seen + 2);
    expect((await move(seen + 1)).result?.conflict).toBeTruthy();
    expect(await order()).toEqual(["s1:W", "s2:W", "s3:W"]);
  });

  it("a team member cannot be added and the list stays", async () => {
    await seed();
    const reply = await send(click("tm:game:g1:sub-add:w", captain, [userId]));
    expect(text(reply)).toContain("on this team");
    expect(await order()).toEqual(["s1:W", "s2:W", "s3:W"]);
  });
});

/** A Captain passes on what the first sub said outside the app. */
const noted = (askId: string, reply: "accept" | "decline") =>
  inServer((sql) =>
    replyAskFor(
      sql,
      { personId: "cap", rank: () => "captain" },
      askId,
      "s1",
      reply,
      nowSeconds(),
      {
        timeZone: "America/Los_Angeles",
        team: { quietStart: "22:00", quietEnd: "08:00" },
      } as never,
    ),
  );

it("lets a sub answer for themselves after a Captain answered for them", async () => {
  const askId = await started("ask-order");
  await noted(askId, "accept");
  expect(await asks()).toMatchObject([{ state: "filled" }]);
  expect(text(await dm("sub-decline", askId, SUBS[0].discord))).toContain(
    "You're out",
  );
  expect(await seats()).toEqual([]);
  expect(await asks()).toMatchObject([{ state: "asking" }]);
  // Their no is theirs now, and stands.
  expect(text(await dm("sub-accept", askId, SUBS[0].discord))).toContain(
    "Passed",
  );
  expect(await seats()).toEqual([]);
});

it("takes a sub's yes in the message after a no said for them", async () => {
  const askId = await started("ask-order");
  await noted(askId, "decline");
  expect(text(await dm("sub-accept", askId, SUBS[0].discord))).toContain(
    "You're in",
  );
  expect(await seats()).toMatchObject([{ person_id: "s1", guest: 1 }]);
});

it.each([
  ["filled", "The spot is filled"],
  ["stopped", "Ask stopped"],
  ["ended", "Ask expired"],
])(
  "says what became of an ask that %s when a sub taps I'm in after a no said for them",
  async (state, word) => {
    const askId = await started("ask-order");
    await noted(askId, "decline");
    await inServer((sql) => sql.exec("UPDATE sub_asks SET state = ?", state));
    const late = text(await dm("sub-accept", askId, SUBS[0].discord));
    expect(late).toContain(word);
    expect(late).not.toContain("Passed");
    expect(await seats()).toEqual([]);
  },
);

it("says what became of a closed ask to a sub who had passed", async () => {
  const askId = await started();
  await dm("sub-decline", askId, SUBS[0].discord);
  await dm("sub-accept", askId, SUBS[1].discord);
  expect(text(await dm("sub-accept", askId, SUBS[0].discord))).toContain(
    SPOT_TAKEN,
  );
});

it("sends a new request to a sub who tapped I'm in on a filled spot that opens again", async () => {
  const askId = await started();
  const [first, second] = SUBS;
  // The first request went out.
  const went = `sub:${askId}:${second.discord}`;
  await inServer((sql) => {
    sql.exec("DELETE FROM notices WHERE id = ?", went);
    recordSubAskSent(sql, went, second.discord, nowSeconds());
  });
  await dm("sub-accept", askId, first.discord);
  expect(text(await dm("sub-accept", askId, second.discord))).toContain(
    SPOT_TAKEN,
  );
  await dm("sub-decline", askId, first.discord);
  const again = await dmFor(second.discord);
  expect(again).toMatchObject({ id: `${went}:2`, ready: "send" });
  expect(again?.message).toContain("sub-accept");
  expect(text(await dm("sub-accept", askId, second.discord))).toContain(
    "You're in",
  );
});
