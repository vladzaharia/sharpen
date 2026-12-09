import { runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { signCookie } from "../src/auth";
import {
  DEMO_TOUR,
  mergeProgress,
  shouldOffer,
  type TourDescriptor,
  type TourProgress,
  tourProblems,
  toursFor,
} from "../src/core/tours";
import {
  canGoBack,
  IDLE,
  isLast,
  position,
  type TourAction,
  tourReducer,
} from "../web/tour/machine";
import { placeCard } from "../web/tour/place";
import { guildId, nextId, userId, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";

const tour: TourDescriptor = {
  id: "test",
  module: "sharpening",
  ranks: ["administrator"],
  version: 1,
  where: "/hollows",
  steps: ["a", "b", "c", "d"].map((anchor) => ({
    anchor,
    kind: "point" as const,
    title: `Step ${anchor}`,
  })),
};
const run = (...actions: TourAction[]) => actions.reduce(tourReducer, IDLE);
const start: TourAction = { type: "start", tour };

describe("tour reducer", () => {
  it("starts by looking for the first anchor and shows it once found", () => {
    const seeking = run(start);
    expect(seeking).toMatchObject({
      phase: "seeking",
      index: 0,
      outcome: null,
    });
    const shown = run(start, { type: "found" });
    expect(shown.phase).toBe("showing");
    expect(position(shown)).toEqual({ n: 1, of: 4 });
    expect(canGoBack(shown)).toBe(false);
    expect(isLast(shown)).toBe(false);
  });
  it("a tour without steps ends quietly", () => {
    expect(run({ type: "start", tour: { ...tour, steps: [] } })).toMatchObject({
      phase: "idle",
      outcome: "quiet",
    });
  });
  it("can start part way and clamps the step", () => {
    expect(run({ type: "start", tour, at: 2 }).index).toBe(2);
    expect(run({ type: "start", tour, at: 9 }).index).toBe(3);
  });
  it("next goes forward and the last next is done", () => {
    const s = run(start, { type: "found" }, { type: "next" });
    expect(s).toMatchObject({ index: 1, phase: "seeking", dir: 1 });
    const last = run(
      start,
      { type: "found" },
      { type: "next" },
      { type: "found" },
      { type: "next" },
      { type: "found" },
      { type: "next" },
      { type: "found" },
    );
    expect(isLast(last)).toBe(true);
    expect(tourReducer(last, { type: "next" })).toMatchObject({
      phase: "idle",
      outcome: "done",
    });
  });
  it("back returns to the step before and does nothing on the first", () => {
    const second = run(
      start,
      { type: "found" },
      { type: "next" },
      { type: "found" },
    );
    expect(tourReducer(second, { type: "back" })).toMatchObject({
      index: 0,
      dir: -1,
      phase: "seeking",
    });
    const first = run(start, { type: "found" });
    expect(tourReducer(first, { type: "back" })).toBe(first);
  });
  it("skip moves on like next; close dismisses; stop ends quietly", () => {
    const shown = run(start, { type: "found" });
    expect(tourReducer(shown, { type: "skip" }).index).toBe(1);
    expect(tourReducer(shown, { type: "close" })).toMatchObject({
      phase: "idle",
      outcome: "dismissed",
    });
    expect(tourReducer(shown, { type: "stop" }).outcome).toBe("quiet");
  });
  it("next, back and skip wait while the anchor is sought", () => {
    const seeking = run(start);
    for (const type of ["next", "back", "skip"] as const)
      expect(tourReducer(seeking, { type })).toBe(seeking);
  });
  it("a missing anchor skips that step and is left out of the count", () => {
    const s = run(
      start,
      { type: "found" },
      { type: "next" },
      { type: "missing" },
    );
    expect(s).toMatchObject({ index: 2, phase: "seeking", skipped: [1] });
    const shown = tourReducer(s, { type: "found" });
    expect(position(shown)).toEqual({ n: 2, of: 3 });
    // Back passes over the missing step too.
    expect(tourReducer(shown, { type: "back" }).index).toBe(0);
  });
  it("backing into a missing first step returns to the step it came from", () => {
    const s = run(
      { type: "start", tour, at: 1 },
      { type: "found" },
      { type: "back" },
      { type: "missing" },
    );
    expect(s).toMatchObject({ index: 1, dir: 1, skipped: [0] });
  });
  it("a missing last step ends the tour as done", () => {
    const s = run(
      { type: "start", tour, at: 2 },
      { type: "found" },
      { type: "next" },
      { type: "missing" },
    );
    expect(s).toMatchObject({ phase: "idle", outcome: "done" });
  });
  it("ends quietly when fewer than two steps could be shown", () => {
    const s = run(
      start,
      { type: "missing" },
      { type: "missing" },
      { type: "missing" },
    );
    expect(s).toMatchObject({ phase: "idle", outcome: "quiet" });
    const two: TourDescriptor = { ...tour, steps: tour.steps.slice(0, 2) };
    expect(run({ type: "start", tour: two }, { type: "missing" }).outcome).toBe(
      "quiet",
    );
  });
  it("hides under a dialog and comes back when it closes", () => {
    const shown = run(start, { type: "found" });
    const hidden = tourReducer(shown, { type: "dialog", open: true });
    expect(hidden).toMatchObject({ hidden: true, phase: "showing", index: 0 });
    expect(tourReducer(hidden, { type: "dialog", open: true })).toBe(hidden);
    expect(tourReducer(hidden, { type: "dialog", open: false }).hidden).toBe(
      false,
    );
  });
  it("an ended tour ignores everything but a new start", () => {
    const ended = run(start, { type: "close" });
    for (const action of [
      { type: "next" },
      { type: "found" },
      { type: "missing" },
      { type: "dialog", open: true },
    ] as TourAction[])
      expect(tourReducer(ended, action)).toBe(ended);
    expect(tourReducer(ended, start).phase).toBe("seeking");
  });
});

describe("tour progress rules", () => {
  const at = (
    status: TourProgress["status"],
    version = 1,
    step = 0,
  ): TourProgress => ({ status, version, step, updatedAt: 1 });
  it("never downgrades within a version", () => {
    const done = at("done");
    expect(mergeProgress(done, at("started"))).toBe(done);
    expect(mergeProgress(done, at("dismissed"))).toBe(done);
    const dismissed = at("dismissed");
    expect(mergeProgress(dismissed, at("started"))).toBe(dismissed);
    expect(mergeProgress(dismissed, at("done")).status).toBe("done");
    expect(mergeProgress(undefined, at("started")).status).toBe("started");
  });
  it("a later version starts afresh; an earlier one is ignored", () => {
    expect(mergeProgress(at("done", 1), at("started", 2))).toMatchObject({
      status: "started",
      version: 2,
    });
    const v2 = at("started", 2);
    expect(mergeProgress(v2, at("done", 1))).toBe(v2);
  });
  it("offers a tour never seen or seen in an earlier version", () => {
    expect(shouldOffer({ version: 1 }, undefined)).toBe(true);
    expect(shouldOffer({ version: 1 }, { version: 1 })).toBe(false);
    expect(shouldOffer({ version: 2 }, { version: 1 })).toBe(true);
  });
  it("filters by module and rank", () => {
    const team: TourDescriptor = {
      ...tour,
      id: "t",
      module: "team",
      ranks: ["captain"],
    };
    const both = [tour, team];
    const ids = (modules: string[], ranks: ("administrator" | "captain")[]) =>
      toursFor(both, { modules: new Set(modules), ranks: new Set(ranks) }).map(
        (t) => t.id,
      );
    expect(ids(["sharpening", "team"], ["administrator"])).toEqual(["test"]);
    expect(ids(["sharpening"], ["captain"])).toEqual([]);
    expect(ids(["sharpening", "team"], ["captain", "administrator"])).toEqual([
      "test",
      "t",
    ]);
  });
});

describe("tour checks", () => {
  const anchors = new Set(DEMO_TOUR.steps.map((step) => step.anchor));
  it("the demo tour passes", () => {
    expect(tourProblems([DEMO_TOUR], anchors)).toEqual([]);
  });
  it("fails a planted bad anchor", () => {
    const planted = {
      ...DEMO_TOUR,
      steps: [
        { ...DEMO_TOUR.steps[0], anchor: "nowhere" },
        ...DEMO_TOUR.steps.slice(1),
      ],
    } as TourDescriptor;
    expect(tourProblems([planted], anchors)).toEqual([
      'tour demo step 1: no data-tour="nowhere" in the web source',
    ]);
  });
  it("fails an unknown module or rank, long text and a duplicate id", () => {
    const bad = {
      ...DEMO_TOUR,
      module: "billing",
      ranks: ["owner"],
      steps: [
        {
          ...DEMO_TOUR.steps[0],
          title: "A title of far too many words",
          body: "one two three four five six seven eight nine ten eleven",
        },
        { ...DEMO_TOUR.steps[1], kind: "do" },
      ],
    } as unknown as TourDescriptor;
    expect(tourProblems([bad, DEMO_TOUR], anchors)).toEqual([
      "tour demo: unknown module billing",
      "tour demo: unknown rank owner",
      "tour demo step 1: title longer than 4 words",
      "tour demo step 1: body longer than 10 words",
      'tour demo step 1: start "one two three four five six seven eight nine ten eleven" with a capital',
      "tour demo step 2: a do step needs its action label",
      "tour demo: id used twice",
    ]);
  });
});

describe("coach card placement", () => {
  const viewports = [
    [390, 844],
    [820, 1180],
    [1440, 900],
  ] as const;
  const toast = 72;
  it("stays inside the viewport and off the anchor at every width", () => {
    for (const [width, height] of viewports) {
      const area = { left: 0, top: 0, width, height: height - toast };
      for (const anchor of [
        { left: 12, top: 80, width: 160, height: 44 },
        { left: width - 180, top: 80, width: 168, height: 44 },
        { left: 12, top: area.height - 60, width: width - 24, height: 44 },
        { left: 12, top: 200, width: width - 24, height: 300 },
      ]) {
        const card = 180;
        const p = placeCard(area, anchor, card);
        expect(p.left).toBeGreaterThanOrEqual(0);
        expect(p.left + p.width).toBeLessThanOrEqual(width);
        expect(p.top).toBeGreaterThanOrEqual(0);
        expect(p.top + card).toBeLessThanOrEqual(area.height);
        const overlaps =
          p.left < anchor.left + anchor.width &&
          anchor.left < p.left + p.width &&
          p.top < anchor.top + anchor.height &&
          anchor.top < p.top + card;
        expect(overlaps, `${width}px ${JSON.stringify(anchor)}`).toBe(false);
      }
    }
  });
  it("docks full width on a phone and points at the anchor on a desktop", () => {
    const phone = placeCard(
      { left: 0, top: 0, width: 390, height: 772 },
      {
        left: 20,
        top: 100,
        width: 100,
        height: 40,
      },
      160,
    );
    expect(phone).toMatchObject({ side: "dock", left: 12, width: 366 });
    const desktop = placeCard(
      { left: 0, top: 0, width: 1440, height: 828 },
      {
        left: 1200,
        top: 100,
        width: 200,
        height: 40,
      },
      160,
    );
    expect(desktop.side).toBe("below");
    expect(desktop.left + desktop.width).toBe(1400);
    expect(desktop.arrow).toBeGreaterThan(0);
  });
});

const secret = "test-session-secret-at-least-32-characters";
async function session(id = userId) {
  return signCookie(
    { id, name: "Member", csrf: "csrf", expires: Date.now() + 600_000 },
    secret,
  );
}
function discord(operator = false) {
  vi.setSystemTime(Date.now() + 61_000);
  outbound.mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    if (/\/members\/\d+$/.test(path))
      return Response.json({ roles: [], user: { username: "Member" } });
    if (path.endsWith("/roles"))
      return Response.json([
        { id: guildId, permissions: operator ? "32" : "0" },
      ]);
    if (path.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: nextId() });
    throw new Error("Unexpected network request");
  });
}
const url = `https://sharpen.example/api/tours?guild=${guildId}`;
async function save(body: Record<string, unknown>, headers: HeadersInit = {}) {
  return SELF.fetch(url, {
    method: "POST",
    headers: {
      Cookie: `sharpen_session=${await session()}`,
      Origin: "https://sharpen.example",
      "Content-Type": "application/json",
      "X-CSRF-Token": "csrf",
      ...headers,
    },
    body: JSON.stringify({
      requestId: crypto.randomUUID(),
      tour: DEMO_TOUR.id,
      status: "started",
      step: 0,
      version: 1,
      ...body,
    }),
  });
}
const rows = () =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.sql
      .exec<{ discord_id: string; status: string; version: number }>(
        "SELECT discord_id, status, version FROM tour_progress",
      )
      .toArray(),
  );

describe("/api/tours", () => {
  it("reads only the caller's own progress, with the CSRF token", async () => {
    discord();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "INSERT INTO tour_progress (discord_id, tour_id, status, step, version, updated_at) VALUES (?, 'demo', 'done', 3, 1, 1)",
        nextId(),
      ),
    );
    const response = await SELF.fetch(url, {
      headers: { Cookie: `sharpen_session=${await session()}` },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      progress: {},
      available: [],
      csrf: "csrf",
    });
    expect((await save({})).status).toBe(200);
    const again = await SELF.fetch(url, {
      headers: { Cookie: `sharpen_session=${await session()}` },
    });
    expect(await again.json()).toMatchObject({
      progress: { demo: { status: "started", step: 0, version: 1 } },
    });
  });
  it("refuses a request without a session or CSRF token, or for another person", async () => {
    discord();
    expect((await SELF.fetch(url)).status).toBe(401);
    expect((await save({}, { "X-CSRF-Token": "wrong" })).status).toBe(403);
    const other = await save({ discordId: nextId() });
    expect(other.status).toBe(403);
    expect(await other.json()).toEqual({
      error: "You can change only your own tours.",
    });
    expect(await rows()).toEqual([]);
    expect((await save({ discordId: userId })).status).toBe(200);
    expect(await rows()).toEqual([
      { discord_id: userId, status: "started", version: 1 },
    ]);
  });
  it("refuses an unknown tour or a step out of range", async () => {
    expectLogs("request_failed:input");
    discord(true);
    const unknown = await save({ tour: "nowhere" });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({
      error: "That tour isn’t available.",
    });
    expect((await save({ step: DEMO_TOUR.steps.length })).status).toBe(400);
    expect(await rows()).toEqual([]);
  });
  it("is idempotent under duplicate and concurrent delivery", async () => {
    discord();
    const requestId = crypto.randomUUID();
    const first = await save({ requestId, status: "done", step: 3 });
    const replays = await Promise.all(
      [1, 2, 3].map(() => save({ requestId, status: "done", step: 3 })),
    );
    const body = await first.json();
    for (const replay of replays) expect(await replay.json()).toEqual(body);
    expect(await rows()).toEqual([
      { discord_id: userId, status: "done", version: 1 },
    ]);
  });
  it("never downgrades, and a version bump starts afresh", async () => {
    discord();
    await save({ status: "done", step: 3 });
    const stale = await save({ status: "started", step: 0 });
    expect(await stale.json()).toMatchObject({
      tour: "demo",
      progress: { status: "done", step: 3, version: 1 },
    });
    await save({ status: "dismissed", step: 1 });
    expect(await rows()).toEqual([
      { discord_id: userId, status: "done", version: 1 },
    ]);
    await save({ status: "started", step: 0, version: 2 });
    expect(await rows()).toEqual([
      { discord_id: userId, status: "started", version: 2 },
    ]);
    // An older tab finishing version 1 does not undo the bump.
    await save({ status: "done", step: 3, version: 1 });
    expect(await rows()).toEqual([
      { discord_id: userId, status: "started", version: 2 },
    ]);
  });
});
