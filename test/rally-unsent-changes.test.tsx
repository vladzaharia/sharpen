import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MARKER_COOKIE, MARKER_LENGTH } from "../src/core/marker";
import {
  todayQuery,
  useCalendarGames,
  useGameRead,
  useHome,
} from "../web/apps/gameday/data";
import { RallyQueues } from "../web/apps/gameday/queues";
import { useRemovePlayer, useSyncNow } from "../web/apps/gameday/team-ops";
import { useOfflineQueue } from "../web/apps/queue";
import { profileQuery } from "../web/client";
import { queryClient } from "../web/query-client";
import { useSignOut } from "../web/workspace";

const page = vi.hoisted(() => {
  const page = {
    origin: "https://sharpen.example",
    hostname: "sharpen.example",
    href: "https://sharpen.example/",
    pathname: "/",
    search: "",
    assign: (_href: string) => {},
  };
  vi.stubGlobal("location", page);
  return page;
});

const viewer = { discordId: "d1", personId: "p1" };
const mine = "sharpen-queue:gameday:g:d1";
const theirs = "sharpen-queue:gameday:g:d2";

function Screen({ run }: { run: () => void }) {
  run();
  return null;
}

/** Runs a hook as a screen's first render does and hands back what it returned. */
function render<T>(
  hook: () => T,
  wrap = (node: ReactNode) => node,
  client = new QueryClient(),
) {
  let value: T | undefined;
  const screen = (
    <Screen
      run={() => {
        value = hook();
      }}
    />
  );
  renderToStaticMarkup(
    <QueryClientProvider client={client}>{wrap(screen)}</QueryClientProvider>,
  );
  return value as T;
}

/** A Rally screen of the signed-in person, with the queues every Rally screen has. */
const rally = <T,>(use: () => T) =>
  render(use, (children) => (
    <RallyQueues
      guild="g"
      team="t"
      identity={{ viewer, csrf: "token" }}
      refresh={async () => ({ error: null })}
    >
      {children}
    </RallyQueues>
  ));

/** The device's queue, the one every Rally screen writes to. */
const device = () =>
  render(() => useOfflineQueue("gameday", "g:d1", async () => null, {}, false))
    .store;

const queued = async (name: string) =>
  (await device().list(name)).map((op) => op.opId);

async function seed(...names: string[]) {
  for (const name of names)
    await device().append(name, { opId: name, at: Date.now(), payload: {} });
}

let online = false;
/** What the server answers, by path; anything else fails the test's request. */
let answers: Record<string, () => Response> = {};
let requests: { path: string; body: string }[] = [];

beforeEach(() => {
  online = false;
  answers = {};
  requests = [];
  // The shared setup drops every stubbed global after each test.
  vi.stubGlobal("location", page);
  // A failure toast waits a frame; there is none here.
  vi.stubGlobal("requestAnimationFrame", () => 0);
  // A browser tab, not an installed window.
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    get: () => online,
  });
  vi.stubGlobal("fetch", async (input: URL, init?: RequestInit) => {
    const path = new URL(input).pathname;
    requests.push({ path, body: String(init?.body ?? "") });
    const answer = answers[path];
    if (!answer) throw new TypeError(`No answer for ${path}`);
    return answer();
  });
});

afterEach(async () => {
  await device().clearAll();
  Reflect.deleteProperty(navigator, "onLine");
});

describe("unsent changes belong to the person signed in", () => {
  /** The reads of Rally alone say who answered, maybe late; they touch no queue. */
  async function leftAlone(path: string) {
    // What a read set going has had its turns.
    for (let turn = 0; turn < 5; turn++) await queued(theirs);
    expect(await queued(theirs)).toEqual([theirs]);
    expect(await queued(mine)).toEqual([mine]);
    expect(requests.map((request) => request.path)).toEqual([path]);
  }

  it("the day's read leaves another person's unsent changes", async () => {
    await seed(mine, theirs);
    answers["/api/gameday/today"] = () => Response.json({ viewer, now: 1 });
    await new QueryClient().fetchQuery(todayQuery("g"));
    await leftAlone("/api/gameday/today");
  });

  it.each([
    ["the home page", "/api/gameday/home", () => useHome("g", "t")],
    [
      "the calendar",
      "/api/gameday/calendar",
      () =>
        useCalendarGames("g", "t", viewer, {
          from: "2026-12-01",
          to: "2026-12-31",
        }),
    ],
  ])("%s read leaves another person's unsent changes", async (_, path, use) => {
    await seed(mine, theirs);
    answers[path] = () =>
      Response.json({ viewer, now: 1, guildId: "g", team: { id: "t" } });
    const client = new QueryClient();
    render<unknown>(use, undefined, client);
    const [read] = client.getQueryCache().getAll();
    await read?.fetch().catch(() => undefined);
    await leftAlone(path);
  });

  const game = { id: "game", guildId: "g", viewer, now: 1, revision: 1 };
  it.each([
    ["a full game", game],
    ["an unchanged game", { ...game, unchanged: true }],
  ])("%s read leaves another person's unsent changes", async (_, answer) => {
    await seed(mine, theirs);
    answers["/api/gameday/game"] = () => Response.json(answer);
    const client = new QueryClient();
    render(() => useGameRead("g", "game"), undefined, client);
    const [read] = client.getQueryCache().getAll();
    // An unchanged answer with nothing cached is refused, after it has named the viewer.
    await read?.fetch().catch(() => undefined);
    await leftAlone("/api/gameday/game");
  });

  it("the profile's confirmation removes another person's unsent changes in that server", async () => {
    await seed(mine, theirs);
    rally(() => null);
    // The session this page belongs to, as its cookie names it.
    vi.stubGlobal("document", {
      cookie: `${MARKER_COOKIE}=${"m".repeat(MARKER_LENGTH)}`,
      visibilityState: "visible",
      addEventListener: () => {},
    });
    answers["/api/profile"] = () =>
      Response.json({
        now: 1,
        profile: { discord_id: viewer.discordId, person: { id: "p1" } },
      });
    await queryClient.fetchQuery(profileQuery("g"));
    await vi.waitFor(async () => expect(await queued(theirs)).toEqual([]));
    expect(await queued(mine)).toEqual([mine]);
    expect(requests.map((request) => request.path)).toEqual(["/api/profile"]);
    queryClient.clear();
  });

  it.each([
    ["signing out", () => Response.json({})],
    [
      "signing out of a session that has ended",
      () => Response.json({ error: "Sign in again." }, { status: 401 }),
    ],
  ])("%s removes every unsent change from the device", async (_, logout) => {
    await seed(mine, theirs);
    answers["/api/session"] = () => Response.json({ csrf: "token" });
    answers["/api/logout"] = logout;
    const left = new Promise<string>((resolve) => {
      page.assign = resolve;
    });
    render(useSignOut, undefined, queryClient).signOut();
    await left;
    expect(await queued(mine)).toEqual([]);
    expect(await queued(theirs)).toEqual([]);
  });
});

describe("a team change the server answers with 401", () => {
  const name = "sharpen-queue:gameday:g:d1:sync:t";

  it("stays on the device and goes out first when the same person signs in again", async () => {
    online = true;
    const path = "/api/gameday/bench/league";
    answers[path] = () =>
      Response.json({ error: "Sign in again." }, { status: 401 });
    rally(() => useSyncNow("g", "t")).run();
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    // Whatever the refusal does to the queue has happened by the next turns.
    for (let turn = 0; turn < 5; turn++) await vi.advanceTimersByTimeAsync(0);
    const [kept, ...rest] = await device().list(name);
    expect(rest).toEqual([]);
    expect(kept?.payload).toEqual({ action: "sync-now", team: "t" });
    expect(requests).toHaveLength(1);

    answers["/api/gameday/today"] = () => Response.json({ viewer, now: 1 });
    await new QueryClient().fetchQuery(todayQuery("g"));
    expect(await queued(name)).toEqual([kept?.opId]);
    requests = [];
    answers[path] = () => Response.json({ saved: true });
    rally(() => useSyncNow("g", "t")).run();
    await vi.waitFor(async () => expect(await queued(name)).toEqual([]));
    expect(JSON.parse(requests[0]?.body ?? "{}")).toMatchObject({
      requestId: kept?.opId,
    });
  });
});

describe("a queued team change", () => {
  it("holds the player's id and not their name", async () => {
    const name = "sharpen-queue:gameday:g:d1:remove:p2";
    rally(() =>
      useRemovePlayer({
        guild: "g",
        team: "t",
        personId: "p2",
        name: "Sam Ortiz",
        onRemoved: () => {},
      }),
    ).run();
    await vi.waitFor(async () => expect(await queued(name)).toHaveLength(1));
    const [op] = await device().list(name);
    expect(op?.payload).toEqual({
      action: "player-remove",
      team: "t",
      personId: "p2",
    });
    expect(JSON.stringify(op)).not.toContain("Sam");
  });
});
