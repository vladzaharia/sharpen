import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { enqueueNotice } from "../src/core/delivery";
import {
  SETTLED_NOTICE_DELAY_MS,
  withdrawSettledNotices,
} from "../src/sharpening/settled-notices";
import {
  action,
  admin,
  creation,
  failure,
  guildId,
  interaction,
  namespace,
  nextId,
  registeredHandle,
  registerPlayer,
  sentText,
  userId,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";

const booked = "radius-1_2",
  other = "radius-5_8";
const operator = {
  ...admin,
  id: nextId(),
  permissions: "0",
  roles: [nextId()],
};
const second = { ...operator, id: nextId() };
const request = () => crypto.randomUUID();
const save = (payload: Record<string, unknown>, actor = operator) =>
  workshop().submitProfile(actor, { requestId: request(), ...payload });
async function session(hollow = booked) {
  const event = creation();
  await registeredHandle(event);
  await workshop().mutate(admin, guildId, {
    action: "settings",
    requestId: request(),
    settings: { operatorRoleId: operator.roles[0] },
  });
  await registeredHandle(action(event.id, "book", userId, hollow));
  return event.id;
}
const settle = (sessionId: string, over: Record<string, unknown> = {}) => ({
  action: "profile-complete",
  profileId: userId,
  sessionId,
  slot: 0,
  hollow: booked,
  cyclesPerBlade: 6,
  ...over,
});
const row = async (sessionId: string) => {
  const found = (await workshop().eventRoster(operator, sessionId))
    .reservations[0];
  if (!found) throw new Error("No reservation");
  return found;
};
const undo = async (sessionId: string, completedAt?: number) => ({
  requestId: request(),
  action: "profile-undo",
  profileId: userId,
  sessionId,
  completedAt: completedAt ?? (await row(sessionId)).completed_at,
});
const ring = async (id = booked) =>
  (await workshop().sharpenerDashboard(operator, guildId)).hollows.find(
    (h) => h.id === id,
  );
const stored = <T extends Record<string, SqlStorageValue>>(query: string) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.sql.exec<T>(query).toArray(),
  );
const outcomes = () =>
  stored<{ id: string; message: string; next_attempt: number }>(
    "SELECT id, message, next_attempt FROM notices WHERE id LIKE 'done:%' OR id LIKE 'undone:%' ORDER BY id",
  );
/** Lets the waiting DMs leave now, once. */
const deliver = async () => {
  await runInDurableObject(workshop(), async (_, state) => {
    state.storage.sql.exec("UPDATE notices SET next_attempt = 0");
    await state.storage.setAlarm(Date.now());
  });
  await runDurableObjectAlarm(workshop());
};

type Call = { method: string; url: string; text: string };
let calls: Call[] = [];
/** What Discord does with the next outcome DM; the default accepts it as message 900. */
let onMessage: () => Promise<Response> | Response;
beforeEach(() => {
  calls = [];
  onMessage = () => Response.json({ id: "900" });
  outbound.mockImplementation(async (url, init) => {
    const call = {
      method: String(init?.method),
      url: String(url),
      text: sentText(init?.body),
    };
    const dm = /channels\/800\/messages/.test(call.url);
    if (dm) calls.push(call);
    if (call.url.endsWith("/users/@me/channels"))
      return Response.json({ id: "800" });
    if (dm && call.method === "POST" && /skates are done/.test(call.text))
      return onMessage();
    return Response.json({ id: nextId(), guild_id: guildId, type: 0 });
  });
});
const sentAs = (method: string) =>
  calls.filter((call) => call.method === method);
const aboutSkates = () =>
  calls.filter((call) => /skates are done|ot yet, your skates/.test(call.text));

describe("undo of a settled pair", () => {
  it("puts the pair back as it stood and takes the waiting message with it", async () => {
    const id = await session();
    const before = await row(id);
    const at = Date.now();
    const saved = await save(settle(id, { note: "Left heel is soft" }));
    expect(saved).toMatchObject({
      result: { saved: true, completedAt: expect.any(Number) },
    });
    const [waiting] = await outcomes();
    expect(waiting?.next_attempt).toBeGreaterThanOrEqual(
      at + SETTLED_NOTICE_DELAY_MS,
    );
    expect(await ring()).toMatchObject({ uses: 1, cycles_used: 12 });
    expect(await save(await undo(id))).toHaveProperty("result");
    expect(await row(id)).toEqual(before);
    expect(before).toMatchObject({ completed_at: null, slot: 0 });
    expect(await ring()).toMatchObject({ uses: 0, cycles_used: 0 });
    expect(await outcomes()).toEqual([]);
    expect(await stored("SELECT id FROM usage_log")).toEqual([]);
    await deliver();
    expect(aboutSkates()).toEqual([]);
  });

  it("takes back Not sharpened too", async () => {
    const id = await session();
    await save(settle(id, { pairs: 0 }));
    expect(await row(id)).toMatchObject({ outcome: "not-sharpened" });
    await save(await undo(id));
    expect(await row(id)).toMatchObject({ outcome: null, completed_at: null });
    expect(await outcomes()).toEqual([]);
  });

  it("gives back the hollow the player had before", async () => {
    const id = await session();
    await save(
      settle(id, {
        hollow: other,
        cyclesPerBlade: 10,
        hollowChangeConfirmed: true,
      }),
    );
    expect(await workshop().profile(operator, userId)).toMatchObject({
      current_hollow: other,
    });
    await save(await undo(id));
    expect(await workshop().profile(operator, userId)).toMatchObject({
      current_hollow: booked,
      history: [],
    });
    expect(await row(id)).toMatchObject({ hollow_id: booked });
  });

  it("rewrites the sent message in place, also after a restart", async () => {
    const id = await session();
    await save(settle(id));
    await deliver();
    expect(aboutSkates()).toHaveLength(1);
    await evictDurableObject(workshop());
    await save(await undo(id));
    await deliver();
    const [edit] = sentAs("PATCH");
    expect(edit?.url).toMatch(/channels\/800\/messages\/900$/);
    expect(edit?.text).toContain("your skates are still with ");
    expect(aboutSkates()).toHaveLength(2);
    // Settled again, the player hears of it in a message of its own.
    await save(settle(id));
    await deliver();
    expect(
      sentAs("POST").filter((c) => /skates are done/.test(c.text)),
    ).toHaveLength(2);
    expect(await stored("SELECT id FROM notices")).toEqual([]);
  });

  it("edits a message that was leaving while it was undone", async () => {
    const id = await session();
    await save(settle(id));
    const input = await undo(id);
    let undone: Promise<unknown> | undefined;
    onMessage = async () => {
      undone = save(input);
      await undone;
      return Response.json({ id: "900" });
    };
    await deliver();
    expect(await undone).toHaveProperty("result");
    await deliver();
    expect(sentAs("PATCH")).toHaveLength(1);
    expect(sentAs("PATCH")[0]?.url).toMatch(/messages\/900$/);
    expect(await outcomes()).toEqual([]);
  });

  it("says the new state when a restart left it open whether the message arrived", async () => {
    expectLogs("discord_delivery_retry");
    const id = await session();
    await save(settle(id));
    onMessage = () => new Response("{}", { status: 500 });
    await deliver();
    expect(await outcomes()).toHaveLength(1);
    await evictDurableObject(workshop());
    await save(await undo(id));
    const [queued] = await outcomes();
    expect(queued?.message).toContain("your skates are still with ");
    expect(queued?.message).not.toContain("skates are done");
  });

  const failOnce = async () => {
    expectLogs("discord_delivery_retry");
    onMessage = () => new Response("{}", { status: 500 });
    await deliver();
    expect(await outcomes()).toHaveLength(1);
    onMessage = () => Response.json({ id: "900" });
    calls = [];
  };

  it("sends only the last outcome when a failed message was undone and settled again", async () => {
    const id = await session();
    await save(settle(id));
    await failOnce();
    await save(await undo(id));
    await save(settle(id));
    await deliver();
    await deliver();
    expect(aboutSkates().map((call) => call.method)).toEqual(["POST"]);
    expect(aboutSkates()[0]?.text).toContain("skates are done");
    expect(await outcomes()).toEqual([]);
    // The undo after that still reaches the message that did arrive.
    await save(await undo(id));
    await deliver();
    expect(sentAs("PATCH")).toHaveLength(1);
    expect(sentAs("PATCH")[0]?.text).toContain("your skates are still with ");
  });

  it("sends only the correction when the first message failed", async () => {
    const id = await session();
    await save(settle(id));
    await failOnce();
    await save(settle(id, { correct: true, pairs: 0 }));
    await deliver();
    await deliver();
    expect(sentAs("POST")).toHaveLength(1);
    expect(sentAs("POST")[0]?.text).toContain("were not sharpened");
    expect(await outcomes()).toEqual([]);
  });

  it("drops the edit of an undo that has not left when the pair is settled again", async () => {
    const id = await session();
    await save(settle(id));
    await deliver();
    await save(await undo(id));
    expect((await outcomes())[0]?.id).toMatch(/^undone:/);
    await save(settle(id, { pairs: 0 }));
    await deliver();
    expect(sentAs("PATCH")).toEqual([]);
    expect(sentAs("POST").at(-1)?.text).toContain("were not sharpened");
  });

  it("takes back a message queued before its id carried a time", async () => {
    const id = await session();
    const older = () =>
      runInDurableObject(workshop(), (_, state) => {
        state.storage.sql.exec(
          "UPDATE notices SET id = ? WHERE id LIKE 'done:%'",
          `done:${id}:${userId}`,
        );
      });
    await save(settle(id));
    await older();
    await save(await undo(id));
    expect(await outcomes()).toEqual([]);
    await save(settle(id));
    await older();
    await deliver();
    await save(await undo(id));
    await deliver();
    expect(sentAs("PATCH")[0]?.text).toContain("your skates are still with ");
  });

  it("finds the messages of a session with a long id, and only this pair's", async () => {
    const id = crypto.randomUUID();
    const pair = `${id}:${userId}`;
    const left = await runInDurableObject(workshop(), (_, state) => {
      for (const name of [
        `done:${pair}`,
        `done:${pair}:1`,
        `undone:${pair}:1`,
        `done:${pair}9:1`,
        `done:${id}:9${userId}:1`,
      ])
        enqueueNotice(state.storage, {
          id: name,
          userId,
          ring: "dm.sharpened",
          startsAt: null,
          message: { allowed_mentions: { parse: [] } },
        });
      withdrawSettledNotices(state.storage, id, userId);
      return state.storage.sql
        .exec<{ id: string }>("SELECT id FROM notices ORDER BY id")
        .toArray()
        .map((notice) => notice.id);
    });
    expect(left).toEqual([`done:${pair}9:1`, `done:${id}:9${userId}:1`].sort());
  });

  it("lets one of two sharpeners undo, once", async () => {
    const id = await session();
    await save(settle(id));
    const first = await undo(id);
    const results = await Promise.all([
      save(first),
      save(first),
      save(await undo(id), second),
    ]);
    const refused = results.filter((r) => "error" in r);
    expect(refused).toEqual([
      expect.objectContaining({
        error: expect.stringContaining("already waiting"),
      }),
    ]);
    expect(await ring()).toMatchObject({ uses: 0, cycles_used: 0 });
    // The other sharpener settles it again; the late undo of the first one does not touch that.
    await save(settle(id, { cyclesPerBlade: 7 }), second);
    expect(
      await save({
        ...first,
        requestId: request(),
        completedAt: 1234567890123,
      }),
    ).toMatchObject({ error: expect.stringContaining("changed") });
    expect(await save(first)).toHaveProperty("result");
    expect(await ring()).toMatchObject({ uses: 1, cycles_used: 14 });
  });

  it("refuses the undo of an outcome that was corrected, and sends only the correction", async () => {
    const id = await session();
    await save(settle(id, { note: "Check the edge" }));
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "UPDATE reservations SET completed_at = completed_at - 1000",
      );
    });
    const stale = await undo(id);
    await save(settle(id, { correct: true, pairs: 0 }));
    expect(await save(stale)).toMatchObject({
      error: expect.stringContaining("changed"),
    });
    expect(await outcomes()).toHaveLength(1);
    expect((await outcomes())[0]?.message).not.toContain("skates are done");
    await save(await undo(id));
    expect(await row(id)).toMatchObject({ completed_at: null });
    expect(await outcomes()).toEqual([]);
  });

  it("closes after ten minutes and stays with sharpeners", async () => {
    const id = await session();
    await save(settle(id));
    const input = await undo(id);
    expect(
      await save(input, { ...operator, id: userId, roles: [] }),
    ).toMatchObject({ error: expect.any(String) });
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "UPDATE reservations SET completed_at = completed_at - 601000",
      );
    });
    expect(await save(await undo(id))).toMatchObject({
      error: expect.stringContaining("more than 10 minutes ago"),
    });
    expect(await ring()).toMatchObject({ uses: 1 });
  });

  it("undoes from the Discord receipt", async () => {
    const id = await session();
    await save(settle(id));
    const at = (await row(id)).completed_at;
    const press = (roles: string[]) =>
      interaction({
        type: 3,
        member: {
          user: { id: operator.id, username: "Sharpener" },
          roles,
          permissions: "0",
        },
        data: { custom_id: `sharpen:undo:${id}:${userId}:${at}` },
      });
    await registeredHandle(press([]));
    expect(await row(id)).toMatchObject({ completed_at: at });
    await registeredHandle(press(operator.roles));
    expect(await row(id)).toMatchObject({ completed_at: null });
  });

  it.each([true, false])(
    "says the player is told it is not done yet only if they were told it was: %s",
    async (delivered) => {
      const id = await session();
      await save(settle(id));
      const at = (await row(id)).completed_at;
      if (delivered) await deliver();
      const input = interaction({
        type: 3,
        member: {
          user: { id: operator.id, username: "Sharpener" },
          roles: operator.roles,
          permissions: "0",
        },
        data: { custom_id: `sharpen:undo:${id}:${userId}:${at}` },
      });
      const response = await registeredHandle(input);
      const [reply] = await stored<{ response: string }>(
        `SELECT response FROM replies WHERE id = '${input.id}'`,
      );
      const shown = JSON.stringify(response) + (reply?.response ?? "");
      expect(shown).toContain("is back on the list");
      expect(shown.includes("is told it is not done yet")).toBe(delivered);
    },
  );
});

describe("work on a place that changed hands", () => {
  const press = (custom_id: string, data: Record<string, unknown> = {}) =>
    interaction({
      type: data.components ? 5 : 3,
      member: {
        user: { id: operator.id, username: "Sharpener" },
        roles: operator.roles,
        permissions: "0",
      },
      data: { custom_id, ...data },
    });
  const replied = async (input: ReturnType<typeof press>) => {
    const response = await registeredHandle(input);
    const [reply] = await stored<{ response: string }>(
      `SELECT response FROM replies WHERE id = '${input.id}'`,
    );
    return JSON.stringify(response) + (reply?.response ?? "");
  };
  const filled = (hollow = booked) => ({
    components: Object.entries({
      actual_hollow: { values: [hollow] },
      pairs: { values: ["1"] },
      cycles: { values: ["10"] },
      note: { value: "For the first player" },
    }).map(([custom_id, answer]) => ({
      type: 18,
      component: { custom_id, ...answer },
    })),
  });
  const opened = async (sessionId: string) => {
    const menu = await replied(press(`sharpen:manage:${sessionId}`));
    expect(menu).toContain(`sharpen:done:${sessionId}:${userId}`);
    const form = await replied(
      press(`sharpen:complete:${sessionId}`, { values: [userId] }),
    );
    return /sharpen:finish:[^"]*/.exec(form)?.[0] ?? "";
  };
  /** The first player leaves the place and another one books it. */
  const handOver = async (sessionId: string) => {
    expect(
      await save(
        {
          action: "reservation-cancel",
          sessionId,
          profileId: userId,
          slot: 0,
        },
        { ...admin, id: operator.id },
      ),
    ).toHaveProperty("result");
    const next = nextId();
    await registerPlayer(next, booked);
    const book = action(sessionId, "book");
    if (book.member) book.member.user = { id: next, username: "Next" };
    await registeredHandle(book);
    expect(await row(sessionId)).toMatchObject({ user_id: next, slot: 0 });
  };
  const untouched = async (sessionId: string) => {
    expect(await row(sessionId)).toMatchObject({ completed_at: null });
    expect(await stored("SELECT id FROM usage_log")).toEqual([]);
    expect(await outcomes()).toEqual([]);
  };
  // A Discord heading drops the last period.
  const changed = "This reservation changed. Reopen it.";

  it("refuses the form of the player who left", async () => {
    const id = await session();
    const form = await opened(id);
    await handOver(id);
    expect(await replied(press(form, filled()))).toContain(
      changed.slice(0, -1),
    );
    await untouched(id);
  });

  it.each(["confirm", "back"])(
    "refuses %s on the passes of the player who left",
    async (choice) => {
      const id = await session();
      const finish = press(await opened(id), filled(other));
      expect(await replied(finish)).toContain("That is a hollow change");
      await handOver(id);
      expect(
        await replied(press(`sharpen:finish-${choice}:${finish.id}`)),
      ).toContain(changed.slice(0, -1));
      await untouched(id);
    },
  );

  it("refuses a form or a confirmation that names only the place", async () => {
    const id = await session();
    expect(
      await replied(press(`sharpen:complete:${id}`, { values: ["0"] })),
    ).toContain(changed.slice(0, -1));
    expect(
      await replied(press(`sharpen:finish:${id}:0:e0`, filled())),
    ).toContain(changed.slice(0, -1));
    const finish = press(await opened(id), filled(other));
    await replied(finish);
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec("UPDATE pending_completions SET player_id = NULL");
    });
    expect(
      await replied(press(`sharpen:finish-confirm:${finish.id}`)),
    ).toContain(changed.slice(0, -1));
    await untouched(id);
  });

  it("asks for the player on the web as well", async () => {
    const id = await session();
    const complete = (over: Record<string, unknown>) =>
      failure((instance) =>
        instance.mutate(operator, guildId, {
          action: "complete",
          requestId: request(),
          sessionId: id,
          slot: 0,
          ...over,
        }),
      );
    expect(await complete({})).toBe(changed);
    expect(await complete({ profileId: nextId() })).toBe(changed);
    expect(await save(settle(id, { profileId: nextId() }))).toMatchObject({
      error: changed,
    });
    await untouched(id);
    expect(await complete({ profileId: userId })).toBeFalsy();
    expect(await row(id)).toMatchObject({ outcome: "sharpened" });
  });
});

describe("ring use after the ring was read or replaced", () => {
  const minuteLater = () => vi.setSystemTime(Date.now() + 60_000);
  const read = async (server = guildId) => {
    const at = namespace().getByName(server);
    const { epoch } = await at.equipmentDescriptor(admin, server);
    await at.mutate(admin, server, {
      requestId: request(),
      action: "ring-remaining",
      hollow: booked,
      generation: 1,
      equipmentEpoch: epoch,
      remaining: 100,
    });
  };
  const used = async () => (await ring())?.cycles_used;

  it("keeps a reading by hand when the pair before it is undone", async () => {
    const id = await session();
    await save(settle(id));
    minuteLater();
    await read();
    expect(await used()).toBe(220);
    expect(await save(await undo(id))).toHaveProperty("result");
    expect(await row(id)).toMatchObject({ completed_at: null });
    expect(await ring()).toMatchObject({
      uses: 0,
      ring_uses: 0,
      cycles_used: 220,
    });
    await save(settle(id));
    expect(await ring()).toMatchObject({
      uses: 1,
      ring_uses: 1,
      cycles_used: 232,
    });
  });

  it("keeps a reading by hand when the pair before it is corrected", async () => {
    const id = await session();
    await save(settle(id));
    minuteLater();
    await read();
    expect(await save(settle(id, { correct: true, pairs: 0 }))).toHaveProperty(
      "result",
    );
    expect(await used()).toBe(220);
  });

  it("gives back the use of a pair settled after the reading", async () => {
    const id = await session();
    await read();
    minuteLater();
    await save(settle(id));
    expect(await used()).toBe(232);
    await save(await undo(id));
    expect(await used()).toBe(220);
  });

  it("keeps the reading of another server with the same equipment", async () => {
    const id = await session();
    const peerId = nextId();
    await namespace()
      .getByName(peerId)
      .connectEquipment(
        admin,
        peerId,
        await workshop().equipmentDescriptor(admin, guildId),
      );
    await save(settle(id));
    minuteLater();
    await read(peerId);
    await save(await undo(id));
    expect(await row(id)).toMatchObject({ completed_at: null });
    expect(await ring()).toMatchObject({
      uses: 0,
      ring_uses: 0,
      cycles_used: 220,
    });
    await save(settle(id));
    expect(await ring()).toMatchObject({
      uses: 1,
      ring_uses: 1,
      cycles_used: 232,
    });
  });

  it("leaves the cycles with the ring that did the work when it was replaced", async () => {
    const id = await session();
    await save(settle(id));
    const equipment = await workshop().equipmentDescriptor(
      operator,
      guildId,
      true,
    );
    await workshop().mutate(operator, guildId, {
      action: "replace-ring",
      hollow: booked,
      generation: 1,
      equipmentEpoch: equipment.epoch,
      requestId: request(),
    });
    expect(await save(await undo(id))).toHaveProperty("result");
    expect(await ring()).toMatchObject({
      generation: 2,
      uses: 0,
      ring_uses: 0,
      cycles_used: 0,
    });
    expect((await workshop().dashboard(admin)).ringHistory[0]).toMatchObject({
      ring_uses: 0,
      cycles_used: 12,
    });
    expect(await row(id)).toMatchObject({ completed_at: null });
  });
});

describe.each([
  ["one server", false],
  ["a shared pool", true],
])("ring use of a corrected pair in %s", (_name, shared) => {
  const minuteLater = () => vi.setSystemTime(Date.now() + 60_000);
  let reader = guildId;
  /** In a shared pool, the other server reads and replaces the rings. */
  const start = async () => {
    const id = await session();
    reader = guildId;
    if (shared) {
      reader = nextId();
      await namespace()
        .getByName(reader)
        .connectEquipment(
          admin,
          reader,
          await workshop().equipmentDescriptor(admin, guildId),
        );
    }
    return id;
  };
  const change = async (payload: Record<string, unknown>) => {
    const at = namespace().getByName(reader);
    const { epoch } = await at.equipmentDescriptor(admin, reader);
    minuteLater();
    await at.mutate(admin, reader, {
      requestId: request(),
      hollow: booked,
      generation: 1,
      equipmentEpoch: epoch,
      ...payload,
    });
    minuteLater();
  };
  const read = (hollow = booked) =>
    change({ action: "ring-remaining", hollow, remaining: 100 });
  const correct = async (id: string, over: Record<string, unknown>) => {
    expect(
      await save(
        settle(id, { correct: true, hollowChangeConfirmed: true, ...over }),
      ),
    ).toHaveProperty("result");
    minuteLater();
  };
  const used = async (hollow = booked) => (await ring(hollow))?.cycles_used;
  /** Pairs on the hollow, on the ring in place, and on the rings before it. */
  const counted = async (hollow = booked) => {
    const now = await ring(hollow);
    return [
      now?.uses,
      now?.ring_uses,
      ...(await workshop().dashboard(admin)).ringHistory
        .filter((old) => old.hollow_id === hollow)
        .map((old) => old.ring_uses),
    ];
  };

  it.each([
    ["other passes", { cyclesPerBlade: 9 }],
    ["another note", { note: "Left heel is soft" }],
    ["more pairs", { pairs: 3 }],
  ])("keeps the reading with %s", async (_change, over) => {
    const id = await start();
    await save(settle(id));
    await read();
    await correct(id, { pairs: 0 });
    expect(await used()).toBe(220);
    expect(await counted()).toEqual([0, 0]);
    await correct(id, over);
    expect(await used()).toBe(220);
    expect(await counted()).toEqual([1, 1]);
    // A second round, and the undo of the last one, are still the same work.
    await correct(id, { pairs: 0 });
    await correct(id, over);
    expect(await used()).toBe(220);
    expect(await counted()).toEqual([1, 1]);
    await save(await undo(id));
    expect(await used()).toBe(220);
    expect(await counted()).toEqual([0, 0]);
  });

  it("keeps a reading made between two corrections", async () => {
    const id = await start();
    await save(settle(id));
    minuteLater();
    await correct(id, { pairs: 0 });
    expect(await used()).toBe(0);
    await read();
    await correct(id, {});
    expect(await used()).toBe(220);
    expect(await counted()).toEqual([1, 1]);
  });

  it("charges skates that were not sharpened when the ring was read", async () => {
    const id = await start();
    await save(settle(id, { pairs: 0 }));
    await read();
    await correct(id, {});
    expect(await used()).toBe(232);
    expect(await counted()).toEqual([1, 1]);
    // From here on it is the same work.
    await read();
    await correct(id, { pairs: 0 });
    await correct(id, {});
    expect(await used()).toBe(220);
    expect(await counted()).toEqual([1, 1]);
  });

  it("charges the corrected passes when nobody read the ring", async () => {
    const id = await start();
    await read();
    await save(settle(id));
    minuteLater();
    await correct(id, { pairs: 0 });
    expect(await used()).toBe(220);
    await correct(id, { cyclesPerBlade: 9 });
    expect(await used()).toBe(238);
    await save(await undo(id));
    expect(await used()).toBe(220);
  });

  it("charges another hollow read before the work", async () => {
    const id = await start();
    await read(other);
    await save(settle(id));
    await read();
    await correct(id, { pairs: 0 });
    await correct(id, { hollow: other, cyclesPerBlade: 10 });
    expect(await used()).toBe(220);
    expect(await used(other)).toBe(240);
    expect(await counted()).toEqual([0, 0]);
    expect(await counted(other)).toEqual([1, 1]);
  });

  it("leaves another hollow read after the work", async () => {
    const id = await start();
    await save(settle(id));
    await read(other);
    await correct(id, { pairs: 0 });
    await correct(id, { hollow: other, cyclesPerBlade: 10 });
    expect(await used()).toBe(0);
    expect(await used(other)).toBe(220);
    expect(await counted()).toEqual([0, 0]);
    expect(await counted(other)).toEqual([1, 1]);
    await save(await undo(id));
    expect(await used(other)).toBe(220);
    expect(await counted(other)).toEqual([0, 0]);
  });

  it.each([
    ["the same hollow", booked, 12],
    ["another hollow", other, 0],
  ])(
    "counts the pair on the replaced ring with %s",
    async (_name, hollow, cycles) => {
      const id = await start();
      await save(settle(id));
      await change({ action: "replace-ring", hollow });
      const old = async () =>
        (await workshop().dashboard(admin)).ringHistory[0]?.cycles_used;
      await correct(id, { pairs: 0 });
      expect(await counted(hollow)).toEqual([0, 0, 0]);
      await correct(id, { hollow, cyclesPerBlade: 10 });
      expect(await counted(hollow)).toEqual([1, 0, 1]);
      expect(await old()).toBe(cycles);
      expect(await used(hollow)).toBe(0);
      await save(await undo(id));
      expect(await counted(hollow)).toEqual([0, 0, 0]);
      expect(await old()).toBe(cycles);
      // Recorded again it is new work, on the ring in place.
      await save(
        settle(id, { hollow, hollowChangeConfirmed: true, cyclesPerBlade: 10 }),
      );
      expect(await counted(hollow)).toEqual([1, 1, 0]);
      expect(await used(hollow)).toBe(20);
    },
  );

  it("charges a pair recorded again after an undo", async () => {
    const id = await start();
    await save(settle(id));
    await read();
    await correct(id, { pairs: 0 });
    await save(await undo(id));
    expect(await used()).toBe(220);
    await save(settle(id));
    expect(await used()).toBe(232);
    expect(await counted()).toEqual([1, 1]);
  });

  it("shows the time of the correction", async () => {
    const id = await start();
    await save(settle(id));
    minuteLater();
    await correct(id, { pairs: 0 });
    const at = Date.now();
    await correct(id, {});
    expect(await row(id)).toMatchObject({ completed_at: at });
    expect(
      await stored("SELECT created_at FROM events WHERE kind = 'completed'"),
    ).toEqual([{ created_at: at }]);
  });

  it("refuses a correction to the same outcome and leaves the ring", async () => {
    const id = await start();
    await save(settle(id));
    await read();
    expect(
      await save(settle(id, { correct: true, cyclesPerBlade: 9 })),
    ).toMatchObject({ error: "This reservation is already recorded." });
    expect(await used()).toBe(220);
  });
});

describe("the player's hollow after two pairs", () => {
  const onSkates = async () =>
    (await workshop().profile(admin, userId)).current_hollow;
  const settled = async (hollow: string) => {
    // A pair is booked on what is on the skates.
    const id = await session((await onSkates()) ?? booked);
    vi.setSystemTime(Date.now() + 60_000);
    expect(
      await save(
        settle(id, { hollow, cyclesPerBlade: 10, hollowChangeConfirmed: true }),
      ),
    ).toHaveProperty("result");
    return id;
  };

  it("stays when the older of two cuts to one hollow is undone", async () => {
    const first = await settled(other);
    await settled(other);
    await save(await undo(first));
    expect(await onSkates()).toBe(other);
  });

  it("is the one from before both once both are undone, in either order", async () => {
    for (const order of [
      [0, 1],
      [1, 0],
    ]) {
      const cuts = [await settled(other), await settled(other)];
      for (const at of order) await save(await undo(cuts[at] ?? ""));
      expect(await onSkates()).toBe(booked);
    }
  });

  it("stays when a cut outside a session followed", async () => {
    const id = await settled(other);
    expect(
      await save({
        action: "profile-sharpen",
        profileId: userId,
        hollow: other,
        cyclesPerBlade: 6,
      }),
    ).toHaveProperty("result");
    await save(await undo(id));
    expect(await onSkates()).toBe(other);
  });
});

describe("undo after the session", () => {
  it("leaves a reservation settled once the session takes no more work", async () => {
    const id = await session();
    await save(settle(id));
    const input = await undo(id);
    vi.setSystemTime(new Date("2030-01-11T00:00:00Z"));
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "UPDATE reservations SET completed_at = ?",
        Date.now(),
      );
    });
    expect(await save({ ...input, completedAt: Date.now() })).toMatchObject({
      error: "This session is over.",
    });
    expect(await row(id)).toMatchObject({ outcome: "sharpened" });
  });
});

describe("where a sent outcome went", () => {
  const day = 86_400_000;
  const kept = () => stored("SELECT id FROM settled_notices");

  it("is let go a day later, with nothing else sent", async () => {
    const id = await session();
    await save(settle(id));
    await deliver();
    expect(await kept()).toHaveLength(1);
    const due = Date.now() + day;
    vi.setSystemTime(due - 1);
    await runDurableObjectAlarm(workshop());
    expect(await kept()).toHaveLength(1);
    expect(
      await runInDurableObject(workshop(), (_, state) =>
        state.storage.getAlarm(),
      ),
    ).toBeLessThanOrEqual(due + 100);
    vi.setSystemTime(due + 100);
    await runDurableObjectAlarm(workshop());
    expect(await kept()).toEqual([]);
  });

  it("is kept while the edit of an undo still waits", async () => {
    const id = await session();
    await save(settle(id));
    await deliver();
    await save(await undo(id));
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "UPDATE notices SET next_attempt = ?",
        Date.now() + 2 * day,
      );
    });
    vi.setSystemTime(Date.now() + day + 1000);
    await runDurableObjectAlarm(workshop());
    expect(await kept()).toHaveLength(1);
    await deliver();
    expect(sentAs("PATCH")[0]?.text).toContain("your skates are still with ");
    expect(await kept()).toEqual([]);
  });
});
