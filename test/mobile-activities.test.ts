import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import {
  activityChange,
  activityCommand,
  clearActivities,
  deliverActivities,
  nextActivity,
  setActivity,
} from "../src/mobile/activities";
import type { ActivityGame } from "../src/mobile/agenda";
import { sha256Hex } from "../src/sha256";
import { guildId, userId, workshop } from "./helpers";
import { outbound } from "./setup";

const member = {
  id: userId,
  name: "Private member",
  roles: [],
  permissions: "0",
};
const venue = sha256Hex(new TextEncoder().encode("Home rink"));
const scope = "1".repeat(32);
const token = "9a".repeat(32);
const seconds = () => Math.floor(Date.now() / 1000);
const move = (n: number) => vi.setSystemTime(Date.now() + n * 1000);
const roll = {
  expected: 12,
  arrived: 9,
  goalies: 1,
  missing: 0,
  active: true,
  short: 2,
};

function game(): ActivityGame {
  return {
    start: seconds() + 1800,
    end: seconds() + 5400,
    zone: "America/Los_Angeles",
    practice: false,
    final: false,
    place: "Home rink",
    dressMinutes: 10,
    roll,
  };
}
function command() {
  const { start, end } = game();
  return {
    action: "follow" as const,
    activity: "game-day-test",
    plan: "game-one",
    start,
    end,
    until: end + 2400,
    venue,
    token,
  };
}
const packet = (index: number) =>
  JSON.parse(String(outbound.mock.calls[index]?.[1]?.body)).aps;

async function fixture(
  check: (storage: DurableObjectStorage, bindings: Env) => Promise<void>,
) {
  await workshop().bootstrap(guildId);
  const { privateKey } = (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const der = await crypto.subtle.exportKey("pkcs8", privateKey);
  if (!(der instanceof ArrayBuffer)) throw new Error("Expected a test key");
  const secret = JSON.stringify({
    kid: "TASKTEST01",
    key: btoa(String.fromCharCode(...new Uint8Array(der))),
  });
  const bindings = {
    ...env,
    STRIDE_ACTIVITY_KEY: secret,
    RALLY_ACTIVITY_KEY: secret,
  } as Env;
  outbound.mockImplementation(async () => new Response(null));
  await runInDurableObject(workshop(), (_instance, state) =>
    check(state.storage, bindings),
  );
}

it("accepts only one scoped game, bounded deadlines and a token on a follow", () => {
  const request = { ...command(), scope };
  expect(activityCommand("follow", request)).toEqual(command());
  expect(activityCommand("stop", request)).toEqual({
    action: "stop",
    activity: request.activity,
  });
  for (const change of [
    { token: "123" },
    { plan: "event-other" },
    { plan: "game-https://bad" },
    { activity: "" },
    { venue: "room" },
    { teamView: "true" },
    { teamView: true, until: request.end + 3601 },
    { start: 1.5 },
    { until: request.end + 12 * 3600 },
  ])
    expect(activityCommand("follow", { ...request, ...change })).toBeNull();
  expect(activityCommand("start", request)).toBeNull();
  const data = activityChange(
    { ...game(), place: "Different rink", final: true },
    venue,
  );
  expect(data.rinkChanged).toBe(true);
  expect(data).not.toHaveProperty("roll");
  expect(data).not.toHaveProperty("place");
});

it("carries a player's facts as one optional object, well under Apple's limit", () => {
  // Without facts the push is what an older server sent, and the app keeps its own.
  expect(activityChange(game(), venue)).not.toHaveProperty("facts");
  const facts = {
    opponent: "\u{1F3D2}".repeat(32),
    jersey: "x".repeat(64),
    room: "x".repeat(64),
    beer: true as const,
    result: "Lost 12\u201313 in a shootout",
  };
  const change = activityChange({ ...game(), roll: undefined, facts }, venue);
  expect(change.facts).toEqual(facts);
  const push = JSON.stringify({
    aps: { "content-state": { change: { ...change, checked: seconds() } } },
  });
  expect(new TextEncoder().encode(push).length).toBeLessThan(1024);
});

it("coalesces duplicate follows, survives a restart and sends only anonymous counts and changed times", () =>
  fixture(async (storage, bindings) => {
    let data = game();
    const enrollment = command();
    const register = () =>
      setActivity(
        storage,
        bindings,
        "gameday",
        member,
        "session-row",
        Date.now() + 86400000,
        enrollment,
        () => data,
      );
    expect(await Promise.all([register(), register()])).toEqual([true, true]);
    const entries = Array.from(storage.kv.list({ prefix: "game-activity:" }));
    expect(entries).toHaveLength(1);
    for (const value of [token, member.name, data.place])
      expect(JSON.stringify(entries)).not.toContain(value);
    const authorize = vi.fn(async () => member);
    const tick = () =>
      deliverActivities(storage, bindings, authorize, () => data);
    expect(nextActivity(storage)).toBe(Date.now() + 2000);
    move(2);
    await tick();
    expect(authorize).toHaveBeenCalledWith(userId, "session-row");
    expect(packet(0)["content-state"].change).toMatchObject({
      roll,
      checked: seconds(),
      rinkChanged: false,
    });
    expect(JSON.stringify(packet(0))).not.toMatch(
      /Home rink|Private member|game-one|session-row/,
    );
    expect(packet(0)["stale-date"]).toBe(enrollment.until);
    move(60);
    await tick();
    expect(outbound).toHaveBeenCalledTimes(1);
    expect(authorize).toHaveBeenCalledTimes(1);
    move(180);
    await tick();
    expect(packet(1)["content-state"].change.checked).toBe(seconds());
    data = {
      ...data,
      start: data.start + 600,
      end: data.end + 900,
      place: "New rink",
    };
    move(240);
    await tick();
    expect(packet(2)["content-state"].change).toMatchObject({
      start: data.start,
      end: data.end,
      rinkChanged: true,
    });
    expect(packet(2)["stale-date"]).toBe(data.end);
    move(240);
    await deliverActivities(
      storage,
      bindings,
      async () => null,
      () => data,
    );
    expect(packet(3)).toMatchObject({ event: "end", "content-state": {} });
    expect(nextActivity(storage)).toBeNull();
  }));

it("respects a stop, suspension or token rotation while the first address is being sealed", () =>
  fixture(async (storage, bindings) => {
    const request = command();
    const apply = (body: Parameters<typeof setActivity>[6]) =>
      setActivity(
        storage,
        bindings,
        "gameday",
        member,
        "row",
        Date.now() + 86400000,
        body,
        () => game(),
      );
    const first = apply(request);
    await apply({ action: "stop", activity: request.activity });
    expect(await first).toBe(false);
    expect(nextActivity(storage)).toBeNull();
    const second = apply(request);
    clearActivities(storage);
    expect(await second).toBe(false);
    expect(nextActivity(storage)).toBeNull();
    const replacement = "c5".repeat(32);
    expect(
      await Promise.all([
        apply(request),
        apply({ ...request, token: replacement }),
      ]),
    ).toEqual([false, true]);
    move(2);
    await deliverActivities(
      storage,
      bindings,
      async () => member,
      () => game(),
    );
    expect(outbound).toHaveBeenCalledTimes(1);
    expect(String(outbound.mock.calls[0]?.[0])).toContain(replacement);
  }));

it("reconciles a final recorded while the token was pending and suppresses duplicate updates", () =>
  fixture(async (storage, bindings) => {
    const request = command();
    const data = {
      ...game(),
      roll: undefined,
      final: true,
      start: seconds() - 1,
    };
    expect(
      await setActivity(
        storage,
        bindings,
        "player",
        member,
        "row",
        Date.now() + 86400000,
        { ...request, start: data.start },
        () => data,
      ),
    ).toBe(true);
    const tick = () =>
      deliverActivities(
        storage,
        bindings,
        async () => member,
        () => data,
      );
    move(2);
    await tick();
    expect(packet(0)["content-state"].change).toMatchObject({ final: true });
    move(240);
    await tick();
    expect(outbound).toHaveBeenCalledTimes(1);
  }));

it("ends an early final immediately when there is no trip home to show", () =>
  fixture(async (storage, bindings) => {
    const data = { ...game(), final: true, start: seconds() - 600 };
    await setActivity(
      storage,
      bindings,
      "gameday",
      member,
      "row",
      Date.now() + 86400000,
      { ...command(), start: data.start, until: data.end },
      () => data,
    );
    await deliverActivities(
      storage,
      bindings,
      async () => member,
      () => data,
    );
    expect(packet(0)).toMatchObject({ event: "end", "content-state": {} });
    expect(nextActivity(storage)).toBeNull();
  }));

it("keeps the captain's work separate from travel through a rink move, roll confirmation, and an early final", () =>
  fixture(async (storage, bindings) => {
    const data = game();
    data.roll = { ...roll, goaliesHere: 0 };
    const request = {
      ...command(),
      teamView: true as const,
      until: data.end + 3600,
    };
    expect(activityCommand("follow", request)).toEqual(request);
    const register = (app: "player" | "gameday") =>
      setActivity(
        storage,
        bindings,
        app,
        member,
        "session",
        Date.now() + 86400000,
        request,
        () => data,
      );
    expect(await register("player")).toBe(false);
    expect(await register("gameday")).toBe(true);
    const tick = async (seconds: number) => {
      move(seconds);
      await deliverActivities(
        storage,
        bindings,
        async () => member,
        () => data,
      );
    };
    await tick(2);
    expect(packet(0)["content-state"].change.roll).toEqual({
      ...roll,
      goaliesHere: 0,
    });
    data.place = "Elsewhere";
    data.roll = undefined;
    data.teamTask = "bench";
    data.hasLineup = true;
    await tick(240);
    expect(packet(1)["content-state"].change).toMatchObject({
      teamTask: "bench",
      hasLineup: true,
      rinkChanged: true,
    });
    expect(packet(1)["content-state"].change).not.toHaveProperty("roll");
    expect(packet(1)["stale-date"]).toBe(request.until);
    data.final = true;
    data.teamTask = "attendance";
    await tick(1800);
    expect(packet(2)["content-state"].change).toMatchObject({
      teamTask: "attendance",
      final: true,
    });
    data.teamTask = "mvp";
    await tick(240);
    expect(packet(3)["content-state"].change.teamTask).toBe("mvp");
    expect(packet(3)["content-state"].change).not.toHaveProperty("hasLineup");
    data.teamTask = "complete";
    await tick(240);
    expect(packet(4)).toMatchObject({ event: "end", "content-state": {} });
    expect(nextActivity(storage)).toBeNull();
  }));

it("never publishes an in-flight result after an explicit stop or when the token changes", () =>
  fixture(async (storage, bindings) => {
    const request = command(),
      data = game();
    const register = (value = token) =>
      setActivity(
        storage,
        bindings,
        "gameday",
        member,
        "row",
        Date.now() + 86400000,
        { ...request, token: value },
        () => data,
      );
    await register();
    move(240);
    const second = "ea".repeat(32);
    await deliverActivities(
      storage,
      bindings,
      async () => {
        expect(await register(second)).toBe(true);
        return member;
      },
      () => data,
    );
    expect(outbound).not.toHaveBeenCalled();
    move(240);
    await deliverActivities(
      storage,
      bindings,
      async () => member,
      () => data,
    );
    expect(String(outbound.mock.calls[0]?.[0])).toContain(second);
    move(240);
    await deliverActivities(
      storage,
      bindings,
      async () => {
        await setActivity(
          storage,
          bindings,
          "gameday",
          member,
          "row",
          Date.now() + 86400000,
          { action: "stop", activity: request.activity },
          () => null,
        );
        return member;
      },
      () => data,
    );
    expect(outbound).toHaveBeenCalledTimes(1);
    expect(nextActivity(storage)).toBeNull();
  }));

it("backs off during outages, ends a cancelled game and forgets invalid addresses", () =>
  fixture(async (storage, bindings) => {
    const data = game(),
      request = command();
    const register = () =>
      setActivity(
        storage,
        bindings,
        "gameday",
        member,
        "row",
        Date.now() + 86400000,
        request,
        () => data,
      );
    expect(await register()).toBe(true);
    move(240);
    await deliverActivities(
      storage,
      bindings,
      async () => {
        throw new Error("temporarily unavailable");
      },
      () => data,
    );
    expect(nextActivity(storage)).toBe(Date.now() + 60000);
    expect(outbound).not.toHaveBeenCalled();
    move(60);
    outbound.mockImplementationOnce(
      async () => new Response(null, { status: 503 }),
    );
    await deliverActivities(
      storage,
      bindings,
      async () => member,
      () => data,
    );
    expect(nextActivity(storage)).toBe(Date.now() + 900000);
    move(900);
    await deliverActivities(
      storage,
      bindings,
      async () => member,
      () => null,
    );
    expect(packet(1).event).toBe("end");
    expect(nextActivity(storage)).toBeNull();
    expect(await register()).toBe(true);
    move(240);
    outbound.mockImplementationOnce(
      async () => new Response(null, { status: 410 }),
    );
    await deliverActivities(
      storage,
      bindings,
      async () => member,
      () => data,
    );
    expect(nextActivity(storage)).toBeNull();
    expect(await register()).toBe(true);
    clearActivities(storage);
    expect(nextActivity(storage)).toBeNull();
    expect(
      Array.from(storage.kv.list({ prefix: "game-activity:" })),
    ).toHaveLength(0);
  }));

it("checks game access, limits the lifetime and never sends Rally counts to Stride", () =>
  fixture(async (storage, bindings) => {
    const data = game(),
      request = command();
    const enroll = (current: ActivityGame | null) =>
      setActivity(
        storage,
        bindings,
        "player",
        member,
        "row",
        Date.now() + 10000,
        request,
        () => current,
      );
    expect(await enroll(null)).toBe(false);
    expect(await enroll(data)).toBe(false);
    expect(await enroll({ ...data, roll: undefined, hasLineup: true })).toBe(
      false,
    );
    expect(await enroll({ ...data, roll: undefined, teamTask: "bench" })).toBe(
      false,
    );
    expect(await enroll({ ...data, roll: undefined })).toBe(true);
    move(10);
    await deliverActivities(
      storage,
      bindings,
      async () => member,
      () => data,
    );
    expect(packet(0).event).toBe("end");
    expect(nextActivity(storage)).toBeNull();
  }));

it("names a new rink only when Sharpen knows it, from its own list", () => {
  const start = "Kraken Community Iceplex, Rink 2";
  const before = sha256Hex(new TextEncoder().encode(start));
  const from = "Iceplex, Rink 2";
  const push = (place: string, facts?: ActivityGame["facts"]) =>
    activityChange({ ...game(), place, facts }, before, from);
  expect(push("Iceplex Rink 1").facts).toEqual({ rink: "Rink 1" });
  expect(push("Sno-King Kirkland, Rink 2").facts).toEqual({
    rink: "Sno-King Kirkland",
  });
  expect(push("Sno-King Snoqualmie, Rink B", { beer: true }).facts).toEqual({
    beer: true,
    rink: "Sno-King Snoqualmie, Rink B",
  });
  // Not one character of the game's own text goes out, however it is put.
  expect(push("kraken iceplex RINK 1 (ask for Sam, door 4411)").facts).toEqual({
    rink: "Rink 1",
  });
  expect(
    push("Olympicview Arena, 22202 70th Ave W, Mountlake Terrace").facts,
  ).toEqual({ rink: "Olympicview" });
  // A place we don't know stays on the server, and the card only says it moved.
  const typed = push("42 Elm Street, Seattle, WA 98101");
  expect(typed.rinkChanged).toBe(true);
  expect(typed).not.toHaveProperty("facts");
  expect(JSON.stringify(typed)).not.toContain("Elm");
  // The same rink written another way, and no change, name nothing.
  expect(push("KCI Rink 2")).not.toHaveProperty("facts");
  expect(push(start)).not.toHaveProperty("facts");
});
