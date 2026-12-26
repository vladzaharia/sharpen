import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { keepAway } from "../src/people/removed";
import {
  action,
  admin,
  creation,
  guildId,
  interaction,
  nextId,
  registeredHandle,
  registerPlayer,
  sentText,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

// By day: at night a message waits for the morning.
beforeEach(() => vi.setSystemTime(new Date("2030-01-01T20:00:00Z")));

const booked = "radius-1_2",
  other = "radius-5_8";
const operator = {
  ...admin,
  id: nextId(),
  permissions: "0",
  roles: [nextId()],
};
const manager = { ...operator, id: nextId(), roles: [nextId()] };
const request = () => crypto.randomUUID();
const save = (payload: Record<string, unknown>, actor = operator) =>
  workshop().submitProfile(actor, { requestId: request(), ...payload });
const roster = async (id: string) => {
  const found = await workshop().eventRoster(operator, id);
  if (!found) throw new Error("No session");
  return found;
};
const stored = <T extends Record<string, SqlStorageValue>>(query: string) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.sql.exec<T>(query).toArray(),
  );
const usage = () =>
  stored<{ id: string; cycles: number }>("SELECT id, cycles FROM usage_log");
const walkInRow = async (sessionId: string, id: string) =>
  (
    await stored<{ user_id: string; completed_at: number; session_id: string }>(
      "SELECT * FROM walkins",
    )
  ).find((row) => row.user_id === id && row.session_id === sessionId);

/** A session with one reservation, by `userId`. */
async function session(date = "2030-01-08") {
  const event = creation();
  const named = event.data?.options?.find((option) => option.name === "date");
  if (named) named.value = date;
  await registeredHandle(event);
  await workshop().mutate(admin, guildId, {
    action: "settings",
    requestId: request(),
    settings: {
      operatorRoleId: operator.roles[0],
      managerRoleIds: manager.roles,
    },
  });
  await registeredHandle(action(event.id, "book"));
  return event.id;
}
async function player(hollow = booked) {
  const id = nextId();
  await registerPlayer(id, hollow);
  return id;
}
const add = (sessionId: string, profileId: string, over = {}) => ({
  action: "walkin-add",
  sessionId,
  profileId,
  hollow: booked,
  ...over,
});
const settle = (eventId: string, profileId: string, over = {}) => ({
  action: "profile-sharpen",
  eventId,
  profileId,
  hollow: booked,
  cyclesPerBlade: 6,
  ...over,
});
const press = (
  custom_id: string,
  data: Record<string, unknown> = {},
  type = 3,
  roles = operator.roles,
) =>
  interaction({
    type,
    member: {
      user: { id: operator.id, username: "Sharpener" },
      roles,
      permissions: "0",
    },
    data: { custom_id, ...data },
  });
const answer = (value: unknown) => JSON.stringify(value);
/** What a press left behind for the sharpener to read. */
const replied = async (input: ReturnType<typeof press>) => {
  await registeredHandle(input);
  const [reply] = await stored<{ response: string }>(
    `SELECT response FROM replies WHERE id = '${input.id}'`,
  );
  return reply?.response ?? "";
};

let sent: string[] = [];
beforeEach(() => {
  sent = [];
  outbound.mockImplementation(async (url, init) => {
    if (String(url).endsWith("/users/@me/channels"))
      return Response.json({ id: "800" });
    if (/channels\/800\/messages/.test(String(url)))
      sent.push(sentText(init?.body));
    return Response.json({ id: nextId(), guild_id: guildId, type: 0 });
  });
});
const deliver = async () => {
  await runInDurableObject(workshop(), async (_, state) => {
    state.storage.sql.exec("UPDATE notices SET next_attempt = 0");
    await state.storage.setAlarm(Date.now());
  });
  await runDurableObjectAlarm(workshop());
};

describe("a Walk-in that waits", () => {
  it("waits after the reservations, uses no slot and no ring, also after a restart", async () => {
    const id = await session();
    const first = await player();
    const changing = await player(other);
    const last = await player();
    for (const profileId of [first, changing, last])
      expect(await save(add(id, profileId))).toHaveProperty("result");
    await evictDurableObject(workshop());
    const event = await roster(id);
    // A hollow change goes last, among Walk-ins as among reservations.
    expect(event.order).toEqual([userId, first, last, changing]);
    expect(event.reservations).toHaveLength(1);
    expect(event.walkups).toEqual([]);
    expect(event.walkIns).toHaveLength(3);
    expect(event.walkIns.find((w) => w.user_id === changing)).toMatchObject({
      hollow_change: 1,
      completed_at: null,
      hollow_id: booked,
    });
    expect(await usage()).toEqual([]);
    expect(
      (await workshop().eventRoster({ ...operator, id: nextId() }, id))?.order,
    ).toEqual(event.order);
  });

  it("is added once by two sharpeners and by a repeated request", async () => {
    const id = await session();
    const guest = await player();
    const input = { requestId: request(), ...add(id, guest) };
    const second = { ...operator, id: nextId() };
    const results = await Promise.all([
      save(input),
      save(input),
      save(add(id, guest), second),
    ]);
    expect(results.filter((r) => "result" in r)).toHaveLength(2);
    expect(results.find((r) => "error" in r)).toMatchObject({
      error: "This player is already waiting.",
    });
    expect((await roster(id)).walkIns).toHaveLength(1);
  });

  it("refuses what cannot wait", async () => {
    const id = await session();
    const guest = await player();
    const refused = async (
      payload: Record<string, unknown>,
      actor = operator,
    ) => answer(await save(payload, actor));
    expect(await refused(add(id, userId))).toContain("has a reservation");
    expect(await refused(add(id, guest, { hollow: "nope" }))).toContain(
      "Choose a hollow.",
    );
    expect(await refused(add(id, guest, { note: "x".repeat(201) }))).toContain(
      "under 200 characters",
    );
    expect(await refused(add(nextId(), guest))).toContain("Session not found.");
    expect(
      await refused(add(id, guest), { ...operator, id: guest, roles: [] }),
    ).toContain("error");
    await save(settle(id, guest));
    expect(await refused(add(id, guest))).toContain("already recorded");
    expect((await roster(id)).walkIns).toEqual([]);
  });

  it("is sharpened once, counted once, and goes back to waiting with its note", async () => {
    const id = await session();
    const guest = await player();
    await save(add(id, guest, { note: "Left heel is soft" }));
    const second = { ...operator, id: nextId() };
    const input = settle(id, guest, { note: "Left heel ground flat" });
    await Promise.all([save(input), save(input, second)]);
    expect(await usage()).toEqual([{ id: `event:${id}:${guest}`, cycles: 12 }]);
    let event = await roster(id);
    expect(event.walkIns).toEqual([]);
    expect(event.order).toEqual([userId]);
    expect(event.walkups).toMatchObject([
      { user_id: guest, note: "Left heel ground flat" },
    ]);
    const undo = {
      action: "profile-undo",
      sessionId: id,
      profileId: guest,
      completedAt: event.walkups[0]?.completed_at,
    };
    await evictDurableObject(workshop());
    expect(await save(undo)).toHaveProperty("result");
    expect(await save(undo)).toMatchObject({
      error: "This pair is already waiting.",
    });
    event = await roster(id);
    expect(await usage()).toEqual([]);
    expect(event.walkups).toEqual([]);
    expect(event.walkIns).toMatchObject([
      { user_id: guest, note: "Left heel is soft", completed_at: null },
    ]);
    expect(event.order).toEqual([userId, guest]);
  });

  it("is counted once when saved again after its answer was lost", async () => {
    const id = await session();
    const guest = await player();
    await save(add(id, guest));
    const first = await save(settle(id, guest));
    const completedAt = (await roster(id)).walkups[0]?.completed_at;
    expect(first).toMatchObject({ result: { completedAt } });
    // The form was closed and opened again, so the second save is a new request.
    expect(await save(settle(id, guest))).toMatchObject({
      result: { completedAt },
    });
    expect(await save(settle(id, guest, { hollow: other }))).toMatchObject({
      error: "Already recorded · 1/2″ · 6 passes per blade.",
    });
    expect(await save(settle(id, guest, { pairs: 0 }))).toMatchObject({
      error: "This Walk-in is not waiting.",
    });
    expect(await usage()).toEqual([{ id: `event:${id}:${guest}`, cycles: 12 }]);
    expect(
      await stored(`SELECT kind FROM events WHERE user_id = '${guest}'`),
    ).toEqual([{ kind: "completed" }]);
  });

  it("can be left not sharpened, and still sharpened after that", async () => {
    const id = await session();
    const guest = await player();
    expect(await save(settle(id, guest, { pairs: 0 }))).toMatchObject({
      error: "This Walk-in is not waiting.",
    });
    await save(add(id, guest));
    await save(settle(id, guest, { pairs: 0 }));
    expect((await roster(id)).walkIns).toMatchObject([
      { outcome: "not-sharpened" },
    ]);
    expect(await usage()).toEqual([]);
    await save(settle(id, guest));
    expect((await roster(id)).walkIns).toEqual([]);
    expect(await usage()).toHaveLength(1);
    expect(
      await stored(
        `SELECT kind FROM events WHERE user_id = '${guest}' AND session_id = '${id}'`,
      ),
    ).toEqual([{ kind: "completed" }]);
  });

  it("is removed, takes a slot by reserving, and goes with a cancelled session", async () => {
    const id = await session();
    const guest = await player();
    await save(add(id, guest));
    const remove = {
      action: "walkin-remove",
      sessionId: id,
      profileId: guest,
    };
    expect(await save(remove)).toHaveProperty("result");
    expect(await save(remove)).toMatchObject({
      error: "This Walk-in is not waiting.",
    });
    await save(add(id, guest));
    // Turned away as a Walk-in first; the place he then books starts afresh.
    await save(settle(id, guest, { pairs: 0 }));
    await registeredHandle(action(id, "book", guest));
    let event = await roster(id);
    expect(event.walkIns).toEqual([]);
    expect(event.reservations).toHaveLength(2);
    const leaving = await player();
    await save(add(id, leaving));
    await registeredHandle(
      press(`sharpen:confirm-close:${id}`, {}, 3, operator.roles),
    );
    event = await roster(id);
    expect(event.walkIns).toEqual([]);
    expect(await save(add(id, leaving))).toMatchObject({
      error: "This session was cancelled.",
    });
  });

  it("keeps one outcome in the history of a player who books after being turned away", async () => {
    const id = await session();
    const guest = await player();
    await save(add(id, guest));
    await save(settle(id, guest, { pairs: 0 }));
    await registeredHandle(action(id, "book", guest));
    await save({
      action: "profile-complete",
      profileId: guest,
      sessionId: id,
      slot: 1,
      hollow: booked,
      cyclesPerBlade: 6,
    });
    expect(
      await stored(
        `SELECT kind FROM events WHERE user_id = '${guest}' AND kind != 'reserved'`,
      ),
    ).toEqual([{ kind: "completed" }]);
  });

  it("says how somebody who was removed comes back, in Discord and on the dashboard", async () => {
    const id = await session();
    const guest = await player();
    await runInDurableObject(workshop(), (_, state) => {
      const { sql } = state.storage;
      keepAway(sql, [guest]);
      sql.exec("DELETE FROM profiles WHERE discord_id=?", guest);
    });
    const words = "They were removed. They can come back with /sharpen";
    const read = answer(
      await registeredHandle(
        press(
          `sharpen:walkin:${id}`,
          {
            resolved: {
              users: { [guest]: { id: guest, username: "Guest" } },
              members: { [guest]: { nick: null, roles: [] } },
            },
            components: [
              { type: 18, component: { custom_id: "player", values: [guest] } },
              {
                type: 18,
                component: { custom_id: "hollow", values: [booked] },
              },
              { type: 18, component: { custom_id: "note", value: "" } },
            ],
          },
          5,
        ),
      ),
    );
    expect(read).toContain(words);
    expect(answer(await save(add(id, guest)))).toContain(words);
    expect((await roster(id)).walkIns).toEqual([]);
  });

  it("is added, settled and removed in Discord", async () => {
    const id = await session();
    const guest = nextId();
    const form = answer(await registeredHandle(press(`sharpen:walkin:${id}`)));
    expect(form).toContain("Only sharpeners see it");
    const submit = press(
      `sharpen:walkin:${id}`,
      {
        resolved: {
          users: { [guest]: { id: guest, username: "Guest" } },
          members: { [guest]: { nick: null, roles: [] } },
        },
        components: [
          { type: 18, component: { custom_id: "player", values: [guest] } },
          { type: 18, component: { custom_id: "hollow", values: [booked] } },
          { type: 18, component: { custom_id: "note", value: "Loose blade" } },
        ],
      },
      5,
    );
    await Promise.all([registeredHandle(submit), registeredHandle(submit)]);
    expect((await roster(id)).walkIns).toMatchObject([
      { user_id: guest, name: "Guest", note: "Loose blade" },
    ]);
    const card = answer(await registeredHandle(press(`sharpen:manage:${id}`)));
    expect(card).toContain("Guest");
    expect(card).toContain("Walk-in");
    // Players see neither the note nor the controls.
    const plain = answer(
      await registeredHandle(press(`sharpen:manage:${id}`, {}, 3, [])),
    );
    expect(plain).not.toContain("Loose blade");
    expect(plain).not.toContain("sharpen:walkin");
    const modal = answer(
      await registeredHandle(
        press(`sharpen:complete:${id}`, { values: [guest] }),
      ),
    );
    expect(modal).toContain(`sharpen:finish:${id}:${guest}`);
    expect(modal).toContain("Loose blade");
    const finish = press(
      `sharpen:finish:${id}:${guest}`,
      {
        components: [
          {
            type: 18,
            component: { custom_id: "actual_hollow", values: [booked] },
          },
          { type: 18, component: { custom_id: "pairs", values: ["1"] } },
          { type: 18, component: { custom_id: "cycles", values: ["10"] } },
          { type: 18, component: { custom_id: "note", value: "Fixed" } },
        ],
      },
      5,
    );
    await registeredHandle(finish);
    // The hollow on this player's skates is unknown, so the change is confirmed first.
    expect(await usage()).toEqual([]);
    await evictDurableObject(workshop());
    const confirm = press(`sharpen:finish-confirm:${finish.id}`);
    await Promise.all([registeredHandle(confirm), registeredHandle(confirm)]);
    expect(await usage()).toEqual([{ id: `event:${id}:${guest}`, cycles: 20 }]);
    const at = (await walkInRow(id, guest))?.completed_at;
    const [receipt] = await stored<{ response: string }>(
      `SELECT response FROM replies WHERE id = '${confirm.id}'`,
    );
    expect(receipt?.response).toContain("Guest's 1/2″, 10 passes");
    expect(receipt?.response).toContain(`sharpen:undo:${id}:${guest}:${at}`);
    await registeredHandle(press(`sharpen:undo:${id}:${guest}:${at}`));
    expect((await roster(id)).walkIns).toMatchObject([{ note: "Loose blade" }]);
    const ask = await replied(press(`sharpen:drop:${id}`, { values: [guest] }));
    expect(ask).toContain("Cancel Walk-in");
    await registeredHandle(press(`sharpen:confirm-drop:${id}:${guest}:w`));
    expect((await roster(id)).walkIns).toEqual([]);
  });
});

describe("a reservation cancelled for a player", () => {
  const cancel = (sessionId: string, over = {}) => ({
    action: "reservation-cancel",
    sessionId,
    profileId: userId,
    slot: 0,
    ...over,
  });
  it("frees the place and tells the player once, for two sharpeners and a repeated request", async () => {
    const id = await session();
    const input = { requestId: request(), ...cancel(id) };
    const results = await Promise.all([
      save(input),
      save(input),
      save(cancel(id), manager),
    ]);
    expect(results.find((r) => "error" in r)).toMatchObject({
      error: "This reservation changed. Reopen it.",
    });
    expect((await roster(id)).reservations).toEqual([]);
    await evictDurableObject(workshop());
    await deliver();
    const told = sent.filter((text) => text.includes("cancelled your"));
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/cancelled your \d+:\d\d.[AP]M slot/);
    expect(await usage()).toEqual([]);
  });

  it("belongs to sharpeners and managers", async () => {
    const id = await session();
    for (const player of [
      { ...operator, id: userId, roles: [] },
      { ...operator, id: nextId(), roles: [] },
    ])
      expect(await save(cancel(id), player)).toHaveProperty("error");
    await registeredHandle(
      press(`sharpen:confirm-drop:${id}:${userId}:0`, {}, 3, []),
    );
    expect((await roster(id)).reservations).toHaveLength(1);
    expect(await save(cancel(id), manager)).toHaveProperty("result");
    expect((await roster(id)).reservations).toEqual([]);
  });

  it("refuses finished work", async () => {
    const id = await session();
    await save({
      action: "profile-complete",
      profileId: userId,
      sessionId: id,
      slot: 0,
      hollow: booked,
      cyclesPerBlade: 6,
    });
    expect(await save(cancel(id))).toMatchObject({
      error: "This sharpening is already complete.",
    });
    expect(await save(cancel(id, { slot: 1 }))).toMatchObject({
      error: "This reservation changed. Reopen it.",
    });
  });

  it("asks first in Discord", async () => {
    const id = await session();
    const ask = await replied(
      press(`sharpen:drop:${id}`, { values: [userId] }),
    );
    expect(ask).toContain("Keep it");
    expect((await roster(id)).reservations).toHaveLength(1);
    await registeredHandle(press(`sharpen:confirm-drop:${id}:${userId}:0`));
    expect((await roster(id)).reservations).toEqual([]);
    await deliver();
    expect(sent.join()).toContain("cancelled your");
  });
});

describe("a cancel question that is out of date", () => {
  /** The cancel button of the question a sharpener has open. */
  const asked = async (id: string, player: string) =>
    /sharpen:confirm-drop:[^"]+/.exec(
      await replied(press(`sharpen:drop:${id}`, { values: [player] })),
    )?.[0] ?? "";

  it("keeps the place of a Walk-in who booked meanwhile, and asks about it", async () => {
    const id = await session();
    const guest = await player();
    await save(add(id, guest));
    const walkIn = await asked(id, guest);
    await registeredHandle(action(id, "book", guest));
    const reply = await replied(press(walkIn));
    expect((await roster(id)).reservations).toHaveLength(2);
    expect(reply).toContain("This changed while you had it open");
    expect(reply).toMatch(/6:05\sPM slot\?/);
    await registeredHandle(
      press(/sharpen:confirm-drop:[^"]+/.exec(reply)?.[0] ?? ""),
    );
    expect((await roster(id)).reservations).toHaveLength(1);
  });

  it("keeps a Walk-in who gave up the reservation it asked about", async () => {
    const id = await session();
    const reservation = await asked(id, userId);
    await registeredHandle(action(id, "cancel"));
    await save(add(id, userId));
    const reply = await replied(press(reservation));
    expect((await roster(id)).walkIns).toHaveLength(1);
    expect(reply).toContain("Walk-in?");
  });

  it("keeps a reservation that moved to another slot", async () => {
    const id = await session();
    const reservation = await asked(id, userId);
    await registeredHandle(action(id, "cancel"));
    await registeredHandle(action(id, "book", await player()));
    await registeredHandle(action(id, "book"));
    const slots = async () =>
      (await roster(id)).reservations.map((r) => r.slot).toSorted();
    expect(await slots()).toEqual([0, 1]);
    const reply = await replied(press(reservation));
    expect(await slots()).toEqual([0, 1]);
    expect(reply).toContain("This changed while you had it open");
    expect(reply).toContain(`sharpen:confirm-drop:${id}:${userId}:1`);
  });
});

describe("the note for sharpeners", () => {
  it("comes back with the pair, and at the next session", async () => {
    const id = await session();
    await save({
      action: "profile-complete",
      profileId: userId,
      sessionId: id,
      slot: 0,
      hollow: booked,
      cyclesPerBlade: 6,
      note: "Left heel is soft",
    });
    expect((await roster(id)).reservations[0]).toMatchObject({
      note: "Left heel is soft",
      last_note: "",
    });
    const next = await session();
    expect((await roster(next)).reservations[0]).toMatchObject({
      note: "",
      last_note: "Left heel is soft",
    });
    expect(
      answer(
        await registeredHandle(
          press(`sharpen:complete:${next}`, { values: [userId] }),
        ),
      ),
    ).toContain("Last time: Left heel is soft");
  });
});

describe("a recorded Walk-in that is corrected", () => {
  const evening = Date.parse("2030-01-01T20:00:00Z");
  const row = async (sessionId: string, id: string) =>
    (
      await stored<{
        session_id: string;
        user_id: string;
        completed_at: number;
        first_completed_at: number | null;
        outcome: string;
        prior_note: string;
        confirmation_note: string;
        confirmed_by: string;
      }>("SELECT * FROM walkins")
    ).find((w) => w.session_id === sessionId && w.user_id === id);
  const cut = async (id: string) =>
    (
      await stored<{ current_hollow: string }>(
        `SELECT current_hollow FROM profiles WHERE discord_id = '${id}'`,
      )
    )[0]?.current_hollow;
  const fix = async (
    sessionId: string,
    profileId: string,
    over: Record<string, unknown> = {},
  ) => ({
    ...settle(sessionId, profileId),
    correct: true,
    expectedCompletedAt: (await row(sessionId, profileId))?.completed_at,
    ...over,
  });
  const skip = { pairs: 0, cyclesPerBlade: 0 };
  /** Past the end of every session made here. */
  const later = (days = 30) =>
    vi.setSystemTime(new Date(evening + days * 86_400_000));

  async function recorded(over: Record<string, unknown> = {}) {
    const id = await session();
    const guest = await player();
    await save(add(id, guest, { note: "Left heel is soft" }));
    await save(settle(id, guest, { note: "Ground flat", ...over }));
    return { id, guest };
  }

  it("turns round both ways after the session is over, and charges that evening's ring", async () => {
    const { id, guest } = await recorded({
      hollow: other,
      cyclesPerBlade: 10,
      hollowChangeConfirmed: true,
    });
    later();
    const second = { ...operator, id: nextId() };
    const before = (await row(id, guest))?.completed_at;
    expect(await save(await fix(id, guest, skip), second)).toHaveProperty(
      "result",
    );
    expect(await usage()).toEqual([]);
    expect(await cut(guest)).toBe(booked);
    expect(await row(id, guest)).toMatchObject({
      outcome: "not-sharpened",
      first_completed_at: before,
      prior_note: "Left heel is soft",
      confirmation_note: "Ground flat",
      confirmed_by: second.id,
    });
    later(31);
    expect(
      await save(
        await fix(id, guest, {
          hollow: other,
          cyclesPerBlade: 10,
          hollowChangeConfirmed: true,
          note: "Done after all",
        }),
      ),
    ).toHaveProperty("result");
    expect(
      await stored("SELECT id, cycles, created_at, generation FROM usage_log"),
    ).toEqual([
      {
        id: `event:${id}:${guest}`,
        cycles: 20,
        created_at: before,
        generation: 1,
      },
    ]);
    expect(await cut(guest)).toBe(other);
    expect(await row(id, guest)).toMatchObject({
      outcome: "sharpened",
      prior_note: "Left heel is soft",
      confirmation_note: "Done after all",
      confirmed_by: operator.id,
    });
  });

  it("charges the ring of that evening, not one put on since", async () => {
    const { id, guest } = await recorded();
    // As one recorded before the time was kept: only when it was settled.
    const before = await row(id, guest);
    expect(before).toMatchObject({ first_completed_at: null });
    later(1);
    await workshop().mutate(admin, guildId, {
      action: "replace-ring",
      requestId: request(),
      hollow: booked,
      generation: 1,
    });
    later(2);
    await save(await fix(id, guest, skip));
    await save(await fix(id, guest));
    expect(
      await stored<{ generation: number }>("SELECT generation FROM usage_log"),
    ).toEqual([{ generation: 1 }]);
    expect(await row(id, guest)).toMatchObject({
      first_completed_at: before?.completed_at,
    });
  });

  it("forgets that evening once it is undone, so work recorded anew charges the ring of now", async () => {
    const { id, guest } = await recorded();
    await save(await fix(id, guest, skip));
    await save(await fix(id, guest));
    expect((await row(id, guest))?.first_completed_at).toBeTruthy();
    expect(
      await save({
        action: "profile-undo",
        sessionId: id,
        profileId: guest,
        completedAt: (await row(id, guest))?.completed_at,
      }),
    ).toHaveProperty("result");
    expect(await row(id, guest)).toMatchObject({
      first_completed_at: null,
      completed_at: null,
      prior_note: "Left heel is soft",
      confirmation_note: "Left heel is soft",
    });
    await workshop().mutate(admin, guildId, {
      action: "replace-ring",
      requestId: request(),
      hollow: booked,
      generation: 1,
    });
    later(1);
    await save(settle(id, guest));
    expect(
      await stored<{ generation: number; created_at: number }>(
        "SELECT generation, created_at FROM usage_log",
      ),
    ).toEqual([{ generation: 2, created_at: evening + 86_400_000 }]);
  });

  it("charges the ring of the evening for one not sharpened only where it was never sharpened", async () => {
    const { id, guest } = await recorded(skip);
    later();
    expect(await row(id, guest)).toMatchObject({ first_completed_at: null });
    expect(await save(await fix(id, guest))).toHaveProperty("result");
    expect(await usage()).toEqual([{ id: `event:${id}:${guest}`, cycles: 12 }]);
    expect(await cut(guest)).toBe(booked);
  });

  it("keeps the current hollow of a player sharpened again since", async () => {
    const { id, guest } = await recorded();
    const unserved = await session();
    await save(add(unserved, guest));
    await save(settle(unserved, guest, skip));
    later(1);
    await save({
      action: "profile-sharpen",
      profileId: guest,
      hollow: other,
      cyclesPerBlade: 10,
      hollowChangeConfirmed: true,
    });
    later(2);
    await save(await fix(id, guest, skip));
    expect(await cut(guest)).toBe(other);
    await save(
      await fix(unserved, guest, {
        cyclesPerBlade: 10,
        hollowChangeConfirmed: true,
      }),
    );
    expect(await usage()).toContainEqual({
      id: `event:${unserved}:${guest}`,
      cycles: 20,
    });
    expect(await cut(guest)).toBe(other);
  });

  it("is turned once by a repeated request and by two sharpeners", async () => {
    const { id, guest } = await recorded();
    const input = { requestId: request(), ...(await fix(id, guest, skip)) };
    const first = await save(input);
    expect(await save(input)).toEqual(first);
    expect(first).toHaveProperty("result");
    later(1);
    const both = await fix(id, guest);
    const results = await Promise.all([
      save(both),
      save(both, { ...operator, id: nextId() }),
    ]);
    expect(results.filter((r) => "result" in r)).toHaveLength(1);
    expect(results.find((r) => "error" in r)).toMatchObject({
      error: "This Walk-in changed. Reopen it.",
    });
    expect(await usage()).toHaveLength(1);
  });

  it("is refused to others, to an old receipt, to a reservation and in a cancelled session", async () => {
    const { id, guest } = await recorded();
    const before = await row(id, guest);
    const turn = await fix(id, guest, skip);
    const refused = async (payload: object, actor = operator) =>
      answer(await save(payload as Record<string, unknown>, actor));
    for (const actor of [{ ...operator, id: guest, roles: [] }, manager])
      expect(await refused(turn, actor)).toContain("error");
    for (const expectedCompletedAt of [undefined, null, 1])
      expect(await refused({ ...turn, expectedCompletedAt })).toContain(
        "This Walk-in changed.",
      );
    expect(await refused({ ...turn, pairs: undefined })).toContain(
      "This Walk-in is already recorded.",
    );
    expect(await refused({ ...turn, eventId: undefined })).toContain(
      "Session not found.",
    );
    expect(await refused({ ...turn, profileId: userId })).toContain("error");
    await save({
      action: "profile-complete",
      sessionId: id,
      profileId: userId,
      slot: 0,
      hollow: booked,
      cyclesPerBlade: 6,
    });
    const [reservation] = await stored<{ completed_at: number }>(
      `SELECT completed_at FROM reservations WHERE session_id = '${id}'`,
    );
    expect(reservation?.completed_at).toBeTruthy();
    expect(
      await refused({
        ...turn,
        profileId: userId,
        expectedCompletedAt: reservation?.completed_at,
      }),
    ).toContain("has a reservation");
    expect(await row(id, guest)).toEqual(before);
    expect(await usage()).toHaveLength(2);
  });

  it("is refused in a cancelled session", async () => {
    const { id, guest } = await recorded();
    const turn = await fix(id, guest, skip);
    await registeredHandle(
      press(`sharpen:confirm-close:${id}`, {}, 3, operator.roles),
    );
    expect(await save(turn)).toMatchObject({
      error: "This session was cancelled.",
    });
    expect(await usage()).toHaveLength(1);
  });
});

describe("the report of a month or a season", () => {
  const report = (period: "month" | "season", at: string, actor = operator) =>
    workshop().sharpeningReport(actor, period, Date.parse(at));
  const done = async (period: "month" | "season", at: string) =>
    (await report(period, at)).completed;

  /** A Walk-in sharpened when the clock says `at`, in a session of its own. */
  async function sharpened(at: string) {
    vi.setSystemTime(new Date(at));
    const id = await session(
      at.slice(0, 10) < "2030-01-08" ? undefined : "2030-02-20",
    );
    const guest = await player();
    await save(add(id, guest));
    await save(settle(id, guest));
    return { id, guest };
  }

  it("adds its months up to the season, by the calendar of the server's zone", async () => {
    // 11 PM on Jan 31 in Los Angeles, already February in UTC.
    await sharpened("2030-02-01T07:00:00Z");
    await sharpened("2030-02-10T20:00:00Z");
    expect(await done("month", "2030-01-15T20:00:00Z")).toBe(1);
    expect(await done("month", "2030-02-15T20:00:00Z")).toBe(1);
    const months = Array.from({ length: 12 }, (_, i) =>
      new Date(Date.UTC(2029, 8 + i, 15)).toISOString(),
    );
    let sum = 0;
    for (const month of months) sum += await done("month", month);
    const season = await report("season", "2030-03-01T20:00:00Z");
    expect(sum).toBe(season.completed);
    expect(season.completed).toBe(2);
    expect(season.hollows.find((hollow) => hollow.id === booked)).toMatchObject(
      { completed: 2 },
    );
    expect(await done("season", "2029-08-31T20:00:00Z")).toBe(0);
  });

  it("counts a corrected Walk-in where its work was done, and a removed one not at all", async () => {
    const { id, guest } = await sharpened("2030-01-05T20:00:00Z");
    vi.setSystemTime(new Date("2030-02-05T20:00:00Z"));
    const completed = async () => (await walkInRow(id, guest))?.completed_at;
    const fix = async (over: Record<string, unknown>) =>
      save({
        ...settle(id, guest),
        correct: true,
        expectedCompletedAt: await completed(),
        ...over,
      });
    await fix({ pairs: 0, cyclesPerBlade: 0 });
    expect(await done("month", "2030-01-15T20:00:00Z")).toBe(0);
    await fix({});
    expect(await done("month", "2030-01-15T20:00:00Z")).toBe(1);
    expect(await done("month", "2030-02-15T20:00:00Z")).toBe(0);
  });

  it("is read by those who read all time, and by nobody else", async () => {
    await session();
    const at = "2030-01-15T20:00:00Z";
    await expect(report("month", at, admin)).resolves.toBeTruthy();
    const outsider = { ...operator, id: nextId(), roles: [] };
    // Refused inside the object: across the call it would also be reported as unhandled.
    await runInDurableObject(workshop(), async (server) => {
      await expect(
        server.sharpeningReport(outsider, "month", Date.parse(at)),
      ).rejects.toThrow();
    });
  });
});
