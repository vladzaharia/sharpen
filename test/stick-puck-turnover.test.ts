import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Core } from "../src/core/module";
import { stickPuckModule } from "../src/stick-puck/module";
import { SEATTLE } from "../src/stick-puck/packs/index";
import { saveSpSettings } from "../src/stick-puck/settings";
import { stickPuckTick } from "../src/stick-puck/tick";
import type { WeekSnapshot } from "../src/stick-puck/types";
import { admin, nextId, sentJson, verifyStored, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { arenaWeek, fakeRinks } from "./stick-puck-fixtures";
import { fakeDrawing } from "./support/drawing";
import { swapModule } from "./team-stub";

const WEEK = "2026-12-14";
const NEXT = "2026-12-21";
const RINKS = SEATTLE.rinks.map((r) => r.id);
const listed = { from: WEEK, failNext: true };

const rinks = fakeRinks({
  week: async (from: string): Promise<WeekSnapshot> => ({
    from,
    version: from,
    sessions:
      from === WEEK ? RINKS.flatMap((id) => arenaWeek(id, 0).sessions) : [],
    rinks: RINKS.map((id) => ({
      id,
      fetchedAt: 1_700_000_000_000,
      stale: false,
    })),
  }),
});

let restore = () => {};
beforeAll(() => {
  restore = swapModule({
    ...stickPuckModule,
    tick: (core: Core) => stickPuckTick({ ...core, rinks }),
  });
});
afterAll(() => restore());

type Call = { method: string; url: string; body: string };
const calls: Call[] = [];
beforeEach(async () => {
  fakeDrawing();
  calls.length = 0;
  listed.failNext = false;
  outbound.mockImplementation(async (url, init) => {
    const call = {
      method: String(init?.method),
      url: String(url),
      body: init?.body ? JSON.stringify(sentJson(init.body)) : "",
    };
    calls.push(call);
    // Next week's posts cannot be sent while `failNext` holds.
    if (
      listed.failNext &&
      call.method === "POST" &&
      call.body.includes("Dec 21")
    )
      return new Response(null, { status: 503 });
    if (call.method === "DELETE") return new Response(null, { status: 204 });
    return Response.json({
      id: call.method === "PATCH" ? call.url.split("/").pop() : nextId(),
    });
  });
  vi.setSystemTime(Date.parse("2026-12-15T20:00:00Z"));
  await runInDurableObject(workshop(), (_instance, state) => {
    saveSpSettings(
      state.storage.sql,
      { area: "seattle", channelId: "100000000000000777" },
      admin.id,
      Date.now(),
    );
  });
  await verifyStored();
});

// The rows are written, the posts go out, and what they replace goes.
const pass = async () => {
  for (let i = 0; i < 3; i++) {
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.setAlarm(Date.now()),
    );
    await runDurableObjectAlarm(workshop());
  }
};
const messages = (monday: string) =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.sql
      .exec<{ message_id: string }>(
        "SELECT message_id FROM posts WHERE module = 'stick-puck' AND id GLOB ? AND message_id IS NOT NULL",
        `sp:${monday}:*`,
      )
      .toArray()
      .map((row) => row.message_id),
  );
const deleted = () =>
  calls
    .filter((c) => c.method === "DELETE")
    .map((c) => c.url.split("/").pop() as string);

describe("one week taking over from the last", () => {
  it("deletes last week's posts once, only after next week's are stored", async () => {
    await pass();
    const old = await messages(WEEK);
    expect(old).toHaveLength(RINKS.length);
    expectLogs("discord_delivery_retry");
    // Sunday 6:00 PM, and Discord takes nothing new.
    listed.failNext = true;
    vi.setSystemTime(Date.parse("2026-12-21T02:00:00Z"));
    await pass();
    expect(deleted()).toEqual([]);
    expect(await messages(WEEK)).toEqual(old);
    // Monday, and next week's still has not gone out.
    vi.setSystemTime(Date.parse("2026-12-21T08:00:01Z"));
    await pass();
    expect(deleted()).toEqual([]);
    listed.failNext = false;
    vi.setSystemTime(Date.parse("2026-12-21T12:00:00Z"));
    await pass();
    await pass();
    expect(await messages(NEXT)).toHaveLength(RINKS.length);
    expect(deleted().sort()).toEqual([...old].sort());
  });

  it("keeps last week's posts through a restart until next week's are stored", async () => {
    await pass();
    const old = await messages(WEEK);
    expectLogs("discord_delivery_retry");
    // Discord takes the new posts, but its answers are lost and the object restarts: nothing was stored.
    const usual = outbound.getMockImplementation() as typeof fetch;
    const accepted = new Map<string, string>();
    let lost = true;
    outbound.mockImplementation(async (url, init) => {
      const answer = await usual(url, init);
      if (init?.method !== "POST") return answer;
      const { nonce } = sentJson(init.body as BodyInit) as { nonce: string };
      const id = accepted.get(nonce) ?? nextId();
      accepted.set(nonce, id);
      if (lost) throw new TypeError("Network connection lost");
      return Response.json({ id });
    });
    vi.setSystemTime(Date.parse("2026-12-21T02:00:00Z"));
    await pass();
    await evictDurableObject(workshop());
    await pass();
    expect(accepted.size).toBe(RINKS.length);
    expect(await messages(NEXT)).toEqual([]);
    expect(await messages(WEEK)).toEqual(old);
    expect(deleted()).toEqual([]);
    lost = false;
    calls.length = 0;
    vi.setSystemTime(Date.parse("2026-12-21T02:30:00Z"));
    await pass();
    // What Discord had taken before the restart is the same message after it.
    expect((await messages(NEXT)).sort()).toEqual(
      [...accepted.values()].sort(),
    );
    expect(accepted.size).toBe(RINKS.length);
    expect(deleted().sort()).toEqual([...old].sort());
    expect(calls.findLastIndex((c) => c.method === "POST")).toBeLessThan(
      calls.findIndex((c) => c.method === "DELETE"),
    );
  });

  it("says a week is over while next week's is late", async () => {
    await pass();
    // An arena whose times are all past says so already, and still asks who went.
    const over = calls.filter((c) => c.body.includes("is over for this week"));
    expect(over).toHaveLength(2);
    for (const post of over)
      expect(post.body).toMatch(/"label":"(I went \d|Times I went to")/);
    listed.failNext = true;
    vi.setSystemTime(Date.parse("2026-12-21T08:00:01Z"));
    calls.length = 0;
    await pass();
    expect(deleted()).toEqual([]);
    const edits = calls.filter((c) => c.method === "PATCH");
    expect(edits).toHaveLength(RINKS.length);
    for (const edit of edits) {
      expect(edit.body).toContain("is over for this week");
      expect(edit.body).toContain("Arena site");
      expect(edit.body).not.toContain("I'm going");
      expect(edit.body).not.toContain("I went");
    }
  });
});
