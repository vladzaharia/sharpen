import { notifyManager, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerGameRow } from "../../src/player/views";
import {
  gameQuery,
  homeQuery,
  meQuery,
  savedHeaderQuery,
  scheduleQuery,
} from "../apps/player/api";
import {
  ApiError,
  appsQuery as myAppsQuery,
  profileQuery,
  request,
  serversQuery,
} from "../client";
import { REMOUNT } from "../query-client";
import { fill, type Get } from "./fill";
import { createPerson } from "./person";
import { testPhone } from "./test-phone";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example", search: "" });
});

const ICE = "100000000000000001";
const MAPLE = "100000000000000002";
const KIM = "200000000000000001";
const LEE = "200000000000000002";
const START = Date.parse("2030-01-01T12:00:00Z");
const DAY = 86_400_000;
const HOUR = 3_600_000;

const row = (id: string, team: string) =>
  ({
    id,
    teamId: team,
    teamName: team,
    opponent: "Wolves",
    startsAt: START / 1000 + 3600,
    endsAt: START / 1000 + 7200,
    state: "scheduled",
    mine: null,
    waitlist: null,
    clashWith: null,
    result: null,
  }) as unknown as PlayerGameRow;

/** The server: who is signed in, what they may read, and whether it can be reached. */
const server = {
  person: KIM,
  servers: [ICE, MAPLE],
  /** Servers they are still in and may not use just now. */
  paused: undefined as string[] | undefined,
  manager: false,
  reach: "up" as "up" | "down" | "hanging",
  refusals: new Map<string, () => Response>(),
  asked: [] as string[],
  title: "first",
  /** The person's teams, whose games the lists hold. */
  teams: ["blue", "purple"],
  /** The apps the person has in the first server. */
  apps: ["player", "gameday"],
};
const token = (guildId: string) => ({ csrf: "secret-token", guildId });
function reply(url: URL) {
  const guild = url.searchParams.get("guild") ?? "";
  if (url.pathname.endsWith("servers"))
    return {
      servers: server.servers.map((id) => ({ id, name: `Server ${id}` })),
      paused: server.paused,
      installUrl: "https://install.example",
    };
  if (url.pathname === "/api/apps")
    return {
      apps: server.apps.map((id) => ({
        id,
        name: id,
        route: `/apps/${id}`,
        embedded: "browser",
        fallback: true,
        servers: [
          { guildId: ICE, name: "Ice", icon: null, context: "", today: false },
        ],
      })),
    };
  if (url.pathname === "/api/profile")
    return {
      ...token(guild),
      now: Date.now() / 1000,
      enabledModules: ["team"],
      manager: server.manager,
      teams: [],
      hollows: [],
      profile: {
        discord_id: server.person,
        discord_name: `Name of ${server.person}`,
        person: { id: "p1", name: `Person ${server.person}`, number: "19" },
        codes: [{ id: "1", code: "SECRETCODE", label: "", created_at: 0 }],
        reservations: [],
        history: [],
        used_hollows: [],
      },
    };
  if (url.pathname === "/api/player")
    return {
      ...token(guild),
      hero: null,
      stream: server.teams.slice(0, 1).map((team) => ({
        kind: "unanswered",
        actBy: 1,
        game: { ...row("g1", team), spot: server.title },
      })),
      lastGame: null,
      sharpening: [],
      teams: server.teams.map((id) => ({ id, name: id })),
      timeZone: "America/Los_Angeles",
    };
  if (url.pathname === "/api/player/schedule")
    return {
      ...token(guild),
      teams: [],
      items: server.teams.map((team) => ({
        type: "game",
        startsAt: 1,
        game: row(team, team),
      })),
      arenas: [],
      regions: [],
      timeZone: "America/Los_Angeles",
    };
  if (url.pathname === "/api/player/me")
    return {
      ...token(guild),
      personId: "p1",
      name: "Kim",
      numeral: "19",
      teams: [{ id: "blue", name: "Blue", numeral: "19", coachingView: {} }],
      registration: { number: "19", memberships: [] },
      accessAsks: [],
      phone: "+12065550142",
      discipline: { suspended: true },
      stats: [{ reliability: { noShows: 3 } }],
    };
  const id = url.pathname.split("/").at(-1) ?? "";
  const game = row(id, id.startsWith("p") ? "purple" : "blue");
  return {
    ...token(guild),
    game,
    hero: { stage: "day", game, counts: null, lineup: null },
    whoIsIn: {
      header: { skaters: { in: 1, max: null }, goalies: 0 },
      groups: [
        {
          key: "in",
          rows: [{ personId: "p2", name: "Teammate", numeral: "" }],
        },
      ],
      gap: null,
      duties: [],
      viewerIsSub: false,
    },
    duties: [],
    sharpening: null,
    ask: null,
    played: null,
    opponent: null,
  };
}

let phone: ReturnType<typeof testPhone>;
const macrotask = globalThis.setTimeout;
/** Lets response bodies, which are no timers, arrive between two steps of the clock. */
async function settle() {
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => macrotask(resolve, 0));
    await vi.advanceTimersByTimeAsync(0);
  }
}
async function tick(ms = 0) {
  await settle();
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
}

/** A promise the test settles when it likes. */
function later<Value>() {
  let resolve = (_: Value) => {};
  let reject = (_: unknown) => {};
  const promise = new Promise<Value>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example", search: "" });
  vi.useFakeTimers({ now: START });
  phone = testPhone();
  Object.assign(server, {
    person: KIM,
    servers: [ICE, MAPLE],
    paused: undefined,
    manager: false,
    reach: "up",
    asked: [],
    title: "first",
    teams: ["blue", "purple"],
    apps: ["player", "gameday"],
  });
  server.refusals.clear();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    server.asked.push(url.pathname);
    if (server.reach === "down") throw new TypeError("Failed to fetch");
    if (server.reach === "hanging")
      return new Promise((_, reject) =>
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        ),
      );
    return server.refusals.get(url.pathname)?.() ?? Response.json(reply(url));
  });
});
afterEach(() => vi.useRealTimers());

const refuse = (
  status: number,
  error = "You can’t open this.",
  code?: string,
) => Response.json({ error, code }, { status });

const denial = (status: number, code?: string) =>
  new ApiError("No.", status, undefined, undefined, code);

type Tab = ReturnType<ReturnType<typeof testPhone>["tab"]>;
/** Reads as a screen does, and says what it would draw. */
function look<Data>(
  { client }: Tab,
  read: { queryKey: readonly unknown[] },
): QueryObserver<Data>;
function look({ client }: Tab, read: { queryKey: readonly unknown[] }) {
  return new QueryObserver(client, { ...read, retry: false });
}
/** Opens the app as `workspace.tsx` does: the servers, the person, then a page. */
async function open(tab = phone.tab(), guild = ICE, withGame = true) {
  const seen = {
    servers: look<{ servers: unknown[] }>(tab, serversQuery(true)),
    profile: look<{ profile: { discord_id: string } }>(
      tab,
      profileQuery(guild),
    ),
    home: look<{ stream: { game: { spot: string } }[] }>(tab, homeQuery(guild)),
    game: look<{ game: { id: string } }>(tab, gameQuery(guild, "g1")),
  };
  const stops: (() => void)[] = [];
  for (const observer of [
    seen.servers,
    seen.profile,
    seen.home,
    ...(withGame ? [seen.game] : []),
  ] as QueryObserver<unknown>[]) {
    stops.push(observer.subscribe(() => {}));
    await tick(1);
  }
  return {
    ...seen,
    ...tab,
    tab,
    close: () => stops.forEach((stop) => void stop()),
  };
}
const drawn = (observer: Pick<QueryObserver, "getCurrentResult">) =>
  observer.getCurrentResult();
const spot = (app: Awaited<ReturnType<typeof open>>) =>
  app.home.getCurrentResult().data?.stream[0]?.game.spot;

const keys = () =>
  phone.records().map(({ key }) => (JSON.parse(key) as string[]).slice(1));

describe("what was read", () => {
  it("is kept for its person, without the token, codes or a readable id in its name", async () => {
    await open();
    expect(phone.records().map(({ server }) => server)).toEqual([
      undefined,
      ICE,
      ICE,
      ICE,
    ]);
    const text = phone.text();
    expect(text).not.toContain("secret-token");
    expect(text).not.toContain("SECRETCODE");
    expect(text).not.toContain("install.example");
    expect([...phone.shelves.keys()].join()).not.toContain(KIM);
    expect([...phone.notes.values()].join()).not.toContain(KIM);
  });

  it("opens the app with every request failing", async () => {
    (await open()).close();
    server.reach = "down";
    const app = await open();
    expect(drawn(app.profile)).toMatchObject({ status: "success" });
    expect(app.profile.getCurrentResult().data?.profile.discord_id).toBe(KIM);
    expect(app.servers.getCurrentResult().data?.servers).toHaveLength(2);
    expect(spot(app)).toBe("first");
    expect(app.game.getCurrentResult().data?.game.id).toBe("g1");
    expect(app.offline.signal.get()).toMatchObject({ on: false });
    expect(app.offline.signal.get().savedAt).toBeLessThan(Date.now());
  });

  it("stands in after 1.5 seconds of silence, and the late answer takes over", async () => {
    (await open()).close();
    let answer = (_: Response) => {};
    vi.mocked(fetch).mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    const tab = phone.tab();
    const profile = look<{ profile: { discord_name: string } }>(
      tab,
      profileQuery(ICE),
    );
    const stop = profile.subscribe(() => {});
    await tick(1_400);
    expect(profile.getCurrentResult().data).toBeUndefined();
    await tick(200);
    expect(profile.getCurrentResult()).toMatchObject({
      isFetchedAfterMount: true,
      isFetching: true,
    });
    const fresh = reply(
      new URL(`https://sharpen.example/api/profile?guild=${ICE}`),
    ) as { profile: { discord_name: string } };
    fresh.profile.discord_name = "New name";
    answer(Response.json(fresh));
    await tick(1);
    expect(profile.getCurrentResult().data?.profile.discord_name).toBe(
      "New name",
    );
    expect(tab.offline.signal.get()).toEqual({
      on: true,
      savedAt: undefined,
      waiting: 0,
    });
    expect(server.asked.filter((path) => path === "/api/profile")).toHaveLength(
      1,
    );
    stop();
  });

  it("is not drawn by a page that a newer build is about to replace", async () => {
    (await open()).close();
    // The server asked for a newer build: the answer is held back until the reload.
    phone.outdated = true;
    server.reach = "hanging";
    const app = await open();
    await tick(2_000);
    expect(drawn(app.profile).data).toBeUndefined();
    expect(spot(app)).toBeUndefined();
  });

  it("is shown before the server answers, then replaced", async () => {
    (await open()).close();
    server.title = "second";
    const tab = phone.tab();
    const home = look<{ stream: { game: { spot: string } }[] }>(
      tab,
      homeQuery(ICE),
    );
    const spots: (string | undefined)[] = [];
    const stop = home.subscribe(({ data }) =>
      spots.push(data?.stream[0]?.game.spot),
    );
    await tick(1);
    expect(spots.filter(Boolean)).toContain("first");
    expect(spots.at(-1)).toBe("second");
    stop();
  });

  it("stays on the page when a refresh fails, with its own age", async () => {
    const app = await open();
    const at = app.home.getCurrentResult().dataUpdatedAt;
    server.reach = "down";
    await tick(60_000);
    void app.home.refetch();
    await tick(1);
    expect(app.home.getCurrentResult()).toMatchObject({
      status: "success",
      error: null,
      dataUpdatedAt: at,
    });
    expect(app.offline.signal.get()).toMatchObject({ on: false, savedAt: at });
    server.reach = "up";
    server.title = "second";
    await expect(app.offline.retry()).resolves.toBe(true);
    expect(spot(app)).toBe("second");
    expect(app.offline.signal.get()).toMatchObject({
      on: true,
      savedAt: undefined,
    });
  });

  it("shows the loss at once when the browser loses its network", async () => {
    const app = await open();
    app.offline.lost();
    expect(app.offline.signal.get().on).toBe(false);
    app.offline.found();
    await tick(1);
    expect(app.offline.signal.get().on).toBe(true);
  });

  it("says that there is still no signal", async () => {
    const app = await open();
    server.reach = "down";
    await expect(app.offline.retry()).resolves.toBe(false);
  });

  it("asks again by itself while there is no signal", async () => {
    const app = await open();
    server.reach = "down";
    await app.offline.retry();
    server.reach = "up";
    await tick(15_000);
    expect(app.offline.signal.get().on).toBe(true);
  });

  it("asks for the page now in view, not for the copy left behind", async () => {
    const app = await open();
    server.reach = "down";
    void app.home.refetch();
    await tick(1);
    app.close();
    const stop = app.game.subscribe(() => {});
    server.reach = "up";
    server.asked = [];
    await expect(app.offline.retry()).resolves.toBe(true);
    expect(server.asked).toEqual(["/api/player/games/g1"]);
    stop();
  });

  it("goes on asking by itself when one turn had nothing to ask for", async () => {
    const app = await open();
    server.reach = "down";
    void app.home.refetch();
    await tick(1);
    app.close();
    await tick(15_000);
    server.reach = "up";
    // Nothing on this page asks by being opened.
    app.game.setOptions({ ...app.game.options, staleTime: Infinity });
    const stop = app.game.subscribe(() => {});
    await tick(15_000);
    expect(app.offline.signal.get().on).toBe(true);
    stop();
  });

  it("never brings back an old copy for a change the person just made", async () => {
    const app = await open();
    server.title = "second";
    let answer = () => {};
    vi.mocked(fetch).mockImplementationOnce(
      async (input) =>
        new Promise((resolve) => {
          answer = () => resolve(Response.json(reply(new URL(String(input)))));
        }),
    );
    let settled = false;
    void app.client
      .invalidateQueries({ queryKey: homeQuery(ICE).queryKey })
      .then(() => {
        settled = true;
      });
    await tick(3_000);
    expect(settled).toBe(false);
    answer();
    await tick(1);
    expect(settled).toBe(true);
    expect(spot(app)).toBe("second");
  });

  it("gives the header its part of a read that is not kept whole", async () => {
    const both = async () => {
      const app = await open();
      const me = look<{ phone: string }>(app.tab, meQuery(ICE));
      const saved = look<{ name: string }>(app.tab, savedHeaderQuery(ICE));
      const stops = [me, saved].map((read) =>
        (read as QueryObserver<unknown>).subscribe(() => {}),
      );
      await tick(1);
      app.close();
      for (const stop of stops) stop();
      return { me: drawn(me), saved: drawn(saved) };
    };
    expect((await both()).me.data).toMatchObject({ phone: "+12065550142" });
    for (const secret of ["+12065550142", "noShows", "suspended", "coaching"])
      expect(phone.text()).not.toContain(secret);
    server.reach = "down";
    const later = await both();
    expect(later.me.data).toBeUndefined();
    expect(later.saved.data).toMatchObject({
      name: "Kim",
      numeral: "19",
      teams: [{ id: "blue", name: "Blue" }],
      memberships: [{ id: "blue" }],
    });
    phone.marker = "marker-of-b";
    expect((await both()).saved.data).toBeNull();
  });

  it.each([
    ["a phone that has its person", false],
    ["a first start", true],
  ])(
    "draws an online start of %s without waiting for a database that hangs",
    async (_, first) => {
      (await open()).close();
      if (first) phone.notes.clear();
      phone.stuck = new Promise<never>(() => {});
      phone.emptied = phone.stuck;
      const app = await open();
      expect(drawn(app.servers).data).toBeDefined();
      expect(drawn(app.profile).data).toBeDefined();
      expect(spot(app)).toBe("first");
      expect(drawn(app.game).data).toBeDefined();
    },
  );

  it("waits once for a database that hangs, not once for each read", async () => {
    (await open()).close();
    phone.stuck = new Promise<never>(() => {});
    server.reach = "down";
    const tab = phone.tab();
    const first = look(tab, serversQuery(true));
    const stop = first.subscribe(() => {});
    await tick(1_600);
    expect(drawn(first).status).toBe("error");
    const next = look(tab, homeQuery(ICE));
    const end = next.subscribe(() => {});
    await tick(1);
    expect(drawn(next).status).toBe("error");
    stop();
    end();
  });

  it("does nothing, and breaks nothing, where the browser keeps nothing", async () => {
    phone.broken = true;
    const app = await open();
    expect(spot(app)).toBe("first");
    server.reach = "down";
    const later = await open();
    expect(drawn(later.home)).toMatchObject({ status: "error" });
  });
});

describe("the end of a copy", () => {
  it.each([
    ["after 14 days", () => vi.setSystemTime(START + 15 * DAY)],
    ["for a clock turned back", () => vi.setSystemTime(START - 1000)],
    [
      "for an older shape",
      () => {
        for (const record of phone.records()) record.version = 0;
      },
    ],
    [
      "for another marker inside a record",
      () => {
        for (const record of phone.records()) record.marker = "other";
      },
    ],
    [
      "for another person inside a record",
      () => {
        for (const record of phone.records()) record.person = "other";
      },
    ],
  ])("comes %s", async (_, change) => {
    (await open()).close();
    change();
    server.reach = "down";
    const app = await open();
    for (const observer of [app.servers, app.profile, app.home, app.game])
      expect(
        (observer as QueryObserver<unknown>).getCurrentResult().data,
      ).toBeUndefined();
    await tick(2_000);
    expect(phone.records()).toEqual([]);
  });

  it("comes for a page that stayed open too", async () => {
    const app = await open();
    server.reach = "down";
    vi.setSystemTime(START + 2 * DAY);
    phone.returned();
    await tick(2_000);
    expect(drawn(app.game).data).toBeUndefined();
    expect(drawn(app.profile).data).toBeDefined();
    expect(keys().some((key) => key.includes("game"))).toBe(false);
    vi.setSystemTime(START + 20 * DAY);
    void app.profile.refetch();
    await tick(2_000);
    expect(drawn(app.profile).data).toBeUndefined();
  });

  it("comes for a page that is left open and never returned to", async () => {
    const app = await open();
    server.reach = "down";
    // A day after the game's end.
    await tick(7_200_000 + DAY + 1_000);
    expect(drawn(app.game).data).toBeUndefined();
    expect(spot(app)).toBe("first");
  });

  it("comes for an open page whose clock is turned back", async () => {
    const app = await open();
    server.reach = "down";
    vi.setSystemTime(START - DAY);
    void app.profile.refetch();
    await tick(2_000);
    expect(drawn(app.profile).data).toBeUndefined();
  });

  it("is not begun for an answer that has ended", async () => {
    const app = await open();
    vi.setSystemTime(START + 2 * DAY);
    void app.game.refetch();
    await tick(1);
    expect(drawn(app.game).data).toBeDefined();
    expect(keys().some((key) => key.includes("game"))).toBe(false);
  });

  it("gives an answer that had ended when it came a short life on the page", async () => {
    const app = await open();
    vi.setSystemTime(START + 3 * DAY);
    void app.game.refetch();
    await tick(1);
    const states: string[] = [];
    const stop = app.game.subscribe(({ data, status }) =>
      states.push(data ? "content" : status),
    );
    const reads = () =>
      server.asked.filter((path) => path.includes("games")).length;
    const before = reads();
    for (let i = 0; i < 3; i++) {
      phone.returned();
      await tick(1);
    }
    expect(reads()).toBe(before);
    server.reach = "down";
    void app.game.refetch();
    await tick(2_000);
    expect(drawn(app.game).data).toBeDefined();

    // After that it is read again in place.
    server.reach = "up";
    vi.setSystemTime(START + 3 * DAY + HOUR);
    phone.returned();
    await tick(1);
    expect(reads()).toBeGreaterThan(before + 1);
    expect(new Set(states)).toEqual(new Set(["content"]));

    vi.setSystemTime(START + 3 * DAY + 2 * HOUR);
    server.reach = "down";
    phone.returned();
    await tick(2_000);
    expect(drawn(app.game).data).toBeUndefined();
    stop();
  });

  it("comes a day after the game for what names others", async () => {
    (await open()).close();
    vi.setSystemTime(START + 7_200_000 + DAY);
    server.reach = "down";
    const app = await open();
    expect(app.game.getCurrentResult().data).toBeUndefined();
    expect(spot(app)).toBe("first");
  });
});

describe("a page that failed", () => {
  it.each([
    ["stays while the app asks again by itself", false, "error"],
    ["loads when somebody asks again", true, "pending"],
  ] as const)("%s", async (_, acting, status) => {
    server.reach = "down";
    const app = await open();
    await tick(2_000);
    expect(drawn(app.home).status).toBe("error");
    server.reach = "hanging";
    phone.acting = acting;
    void app.home.refetch();
    await tick(1);
    expect(drawn(app.home)).toMatchObject({ status, fetchStatus: "fetching" });
    server.reach = "up";
    void app.home.refetch({ cancelRefetch: true });
    await tick(60_000);
    expect(spot(app)).toBe("first");
  });

  it("asks anew once it was emptied", async () => {
    server.refusals.set("/api/player", () => refuse(401));
    const app = await open();
    expect(drawn(app.home).status).toBe("error");
    server.reach = "hanging";
    app.client
      .getQueryCache()
      .find(homeQuery(ICE) as never)
      ?.reset();
    void app.home.refetch();
    await tick(1);
    expect(drawn(app.home).status).toBe("pending");
  });
});

describe("the way out", () => {
  const waiting = (who = KIM) => {
    phone.queue.push(
      { server: ICE, team: "blue", who },
      { server: ICE, team: "purple", who },
      { server: MAPLE, team: "red", who },
    );
  };

  it("signing out leaves nothing", async () => {
    const app = await open();
    waiting();
    phone.marker = undefined;
    await app.offline.signedOut();
    expect(phone.shelves.size).toBe(0);
    expect(phone.notes.size).toBe(0);
    expect(phone.queue).toEqual([]);
    // The screen that signs out tells the phone app itself.
    expect(phone.removed).toEqual(["files"]);
  });

  it.each(["up", "down"] as const)(
    "signing out on another host leaves no answer for the next start (%s)",
    async (reach) => {
      (await open()).close();
      waiting();
      phone.marker = undefined;
      server.reach = reach;
      server.refusals.set("/api/servers", () => refuse(401));
      server.refusals.set("/api/profile-servers", () => refuse(401));
      server.refusals.set("/api/profile", () => refuse(401));
      server.refusals.set("/api/player", () => refuse(401));
      server.refusals.set("/api/player/games/g1", () => refuse(401));
      const app = await open();
      expect(spot(app)).toBeUndefined();
      expect(drawn(app.profile).data).toBeUndefined();
      expect(phone.records()).toEqual([]);
      // Unsent changes stay for the same person, whose note is all that is left.
      expect(phone.queue).toHaveLength(3);
      expect([...phone.notes.keys()]).toEqual(["sharpen-sender"]);
      expect(phone.removed).toEqual([]);
      app.close();

      server.refusals.clear();
      server.reach = "up";
      phone.marker = "marker-of-b";
      server.person = LEE;
      await open();
      expect(phone.queue).toEqual([]);
      expect(phone.removed).toEqual(["files", "device"]);
    },
  );

  it("a marker that cannot be read closes the store and leaves unsent changes", async () => {
    const app = await open();
    waiting();
    phone.marker = undefined;
    void app.home.refetch();
    await tick(1);
    expect(phone.records()).toEqual([]);
    expect(phone.queue).toHaveLength(3);
    expect(phone.removed).toEqual([]);
    // The server still answers the person, and gives them a new marker.
    expect(spot(app)).toBe("first");
    phone.marker = "marker-again";
    void app.profile.refetch();
    await tick(1);
    expect(phone.queue).toHaveLength(3);
    expect(app.offline.held()?.marker).toBe("marker-again");
  });

  it("whose changes wait stays noted until they are gone", async () => {
    const app = await open();
    waiting();
    phone.marker = undefined;
    const emptied = later<void>();
    phone.emptied = emptied.promise;
    const out = app.offline.signedOut();
    await settle();
    expect(app.offline.person.holder()).toBeUndefined();
    expect([...phone.notes.keys()]).toEqual(["sharpen-sender"]);
    emptied.resolve();
    await out;
    expect(phone.notes.size).toBe(0);
  });

  it("changes nobody is noted for go when somebody else is confirmed", async () => {
    phone.queue.push(
      { server: ICE, team: "blue", who: KIM },
      { server: ICE, team: "blue", who: LEE },
    );
    await open();
    expect(phone.queue).toEqual([{ server: ICE, team: "blue", who: KIM }]);
  });

  it("each server the person is confirmed in lets go of somebody else's changes there", async () => {
    // Named by a person of their server, which says nothing in another one.
    phone.queue.push(
      { server: ICE, person: "p-other" },
      { server: MAPLE, person: "p-other" },
      { server: MAPLE, person: "p1" },
    );
    (await open()).close();
    expect(phone.queue).toMatchObject([{ server: MAPLE }, { server: MAPLE }]);
    (await open(phone.tab(), MAPLE)).close();
    expect(phone.queue).toEqual([{ server: MAPLE, person: "p1" }]);
  });

  it("a person whose marker could not be read keeps their own changes", async () => {
    // The phone last knew somebody else, whose session ended by itself.
    phone.marker = "marker-of-b";
    server.person = LEE;
    (await open()).close();
    waiting(LEE);
    phone.marker = undefined;
    server.person = KIM;
    const app = await open();
    waiting();
    phone.marker = "marker-of-a";
    phone.returned();
    void app.profile.refetch();
    await tick(1);
    expect(phone.queue.filter(({ who }) => who === KIM)).toHaveLength(3);
    expect(phone.queue).toHaveLength(3);
    // The phone app would take the changes with the site's data.
    expect(phone.removed).toEqual(["files", "device, but for the site's data"]);
    app.close();
  });

  it("an ended session deletes the answers and leaves unsent changes for the same person", async () => {
    const app = await open();
    waiting();
    server.refusals.set("/api/player", () => refuse(401));
    void app.home.refetch();
    await tick(1);
    expect(app.home.getCurrentResult().data).toBeUndefined();
    expect(phone.records()).toEqual([]);
    expect(app.offline.person.holder()).toBeUndefined();
    expect(phone.queue).toHaveLength(3);
    // The app's own files name nobody, and unsent changes may live in the phone app's storage.
    expect(phone.removed).toEqual([]);
    app.close();
    // A network failure does not bring anything back.
    server.reach = "down";
    const later = await open();
    expect(drawn(later.profile).data).toBeUndefined();
    later.close();

    server.reach = "up";
    server.refusals.clear();
    phone.marker = "second-session-of-a";
    (await open()).close();
    expect(phone.queue).toHaveLength(3);
    expect(phone.records()).not.toEqual([]);
    expect(phone.removed).toEqual([]);
  });

  it("another person after an ended session finds no unsent change", async () => {
    const app = await open();
    waiting();
    server.refusals.set("/api/player", () => refuse(401));
    void app.home.refetch();
    await tick(1);
    app.close();
    server.refusals.clear();
    phone.marker = "marker-of-b";
    server.person = LEE;
    await open();
    expect(phone.queue).toEqual([]);
    expect(phone.removed).toEqual(["files", "device"]);
  });

  it.each(["up", "down", "hanging"] as const)(
    "another person on the same phone sees nothing of the first (%s)",
    async (reach) => {
      (await open()).close();
      waiting();
      phone.marker = "marker-of-b";
      server.person = LEE;
      server.title = "of the second person";
      server.reach = reach;
      const app = await open();
      const seen: unknown[] = [];
      for (const observer of [app.profile, app.home, app.game])
        seen.push((observer as QueryObserver<unknown>).getCurrentResult().data);
      await tick(2_000);
      expect(JSON.stringify(seen)).not.toContain(KIM);
      expect(phone.text()).not.toContain(KIM);
      expect(spot(app)).toBe(
        reach === "up" ? "of the second person" : undefined,
      );
      expect(phone.queue).toHaveLength(reach === "up" ? 0 : 3);
      expect(phone.removed).toEqual(reach === "up" ? ["files", "device"] : []);
    },
  );

  /** Empties the site after `ms`, as the phone app does. */
  const slowly = (ms: number) => () =>
    new Promise<void>((done) =>
      setTimeout(() => {
        phone.shelves.clear();
        phone.notes.clear();
        phone.queue.splice(0);
        done();
      }, ms),
    );
  /** Nothing of anybody is drawn or on the phone. */
  function expectNothing(app: Awaited<ReturnType<typeof open>>) {
    for (const seen of [app.servers, app.profile, app.home, app.game])
      expect(seen.getCurrentResult().data).toBeUndefined();
    expect(phone.records()).toEqual([]);
    expect([...phone.notes.keys()]).toEqual([]);
  }

  it("another person waits until the phone app has cleared the site", async () => {
    (await open()).close();
    phone.marker = "marker-of-b";
    server.person = LEE;
    server.title = "second";
    phone.onDevice = slowly(8_000);
    const next = await open();
    await tick(5_000);
    expect(phone.removed).toEqual(["files", "device"]);
    expect(next.profile.getCurrentResult().data).toBeUndefined();
    expect(next.home.getCurrentResult().data).toBeUndefined();
    expect(phone.records()).toEqual([]);
    expect([...phone.notes.keys()]).toEqual([]);
    await tick(4_000);
    expect(next.profile.getCurrentResult().data?.profile.discord_id).toBe(LEE);
    expect(spot(next)).toBe("second");
    // What was kept after the clear stays.
    expect(phone.records().length).toBeGreaterThan(0);
    next.close();
  });

  it("the phone app is told once who is confirmed, plan or no plan", async () => {
    const app = await open();
    void app.profile.refetch();
    await tick(1);
    const profile = look(app.tab, profileQuery(MAPLE));
    const stop = profile.subscribe(() => {});
    await tick(1);
    expect(phone.told).toEqual([""]);
    stop();
    app.close();
  });

  it("the phone app is told only after what was the other person's is gone", async () => {
    (await open()).close();
    phone.told.length = 0;
    phone.marker = "marker-of-b";
    server.person = LEE;
    phone.onDevice = slowly(8_000);
    const next = await open();
    await tick(5_000);
    expect(phone.told).toEqual([]);
    await tick(4_000);
    expect(phone.told).toEqual(["files,device"]);
    next.close();
  });

  it("the phone app is told nothing while a removal has not finished", async () => {
    let done = () => {};
    phone.emptied = new Promise<void>((resolve) => (done = resolve));
    const app = await open();
    await tick(20_000);
    expect(phone.told).toEqual([]);
    done();
    await tick(1);
    expect(phone.told).toHaveLength(1);
    app.close();
  });

  it("the phone app is told nothing after a removal that failed", async () => {
    (await open()).close();
    phone.told.length = 0;
    phone.marker = "marker-of-b";
    server.person = LEE;
    const failure = Promise.reject(new Error("The queue would not empty."));
    failure.catch(() => {});
    phone.emptied = failure;
    const next = await open();
    await tick(5_000);
    expect(next.profile.getCurrentResult().data?.profile.discord_id).toBe(LEE);
    expect(phone.told).toEqual([]);
    next.close();
  });

  it("the phone app is told nothing when nobody is confirmed", async () => {
    server.refusals.set("/api/profile", () => refuse(401));
    const app = await open();
    expect(phone.told).toEqual([]);
    app.close();
  });

  it("a clear that is still owed goes again before anybody is shown", async () => {
    const asked: boolean[] = [];
    phone.owed = (kept) => {
      asked.push(kept);
      return slowly(8_000)();
    };
    const app = await open();
    await tick(5_000);
    expect(asked).toEqual([false]);
    expect(server.asked).toEqual([]);
    expectNothing(app);
    await tick(4_000);
    expect(spot(app)).toBe("first");
    expect(asked).toEqual([false]);
    app.close();

    // With somebody's data on the phone it takes none of that, and holds nobody up.
    phone.owed = (kept) => {
      asked.push(kept);
      return new Promise(() => {});
    };
    const later = await open();
    expect(asked).toEqual([false, true]);
    expect(spot(later)).toBe("first");
    later.close();
  });

  it("unsent changes of an ended session count as somebody's", async () => {
    const app = await open();
    app.close();
    phone.marker = undefined;
    const asked: boolean[] = [];
    phone.owed = (kept) => void asked.push(kept);
    (await open()).close();
    expect(asked).toEqual([true]);
  });

  it("another person under the same marker still clears the first one's copies", async () => {
    const app = await open();
    waiting();
    server.person = LEE;
    void app.profile.refetch();
    await tick(1);
    expect(phone.text()).not.toContain(KIM);
    expect(phone.queue).toEqual([]);
    const holder = app.offline.person.holder();
    for (const record of phone.records())
      expect(record.person).toBe(holder?.person);
    // The page asked again as the second person.
    expect(app.profile.getCurrentResult().data?.profile.discord_id).toBe(LEE);
  });

  it.each([
    ["the same person", KIM, 0],
    ["somebody else", LEE, 1],
  ])(
    "an open page is covered under a new marker until the server names %s",
    async (_, who, emptied) => {
      const app = await open();
      const drafts: boolean[] = [];
      const stop = app.home.subscribe(({ data }) => drafts.push(!!data));
      phone.marker = "marker-of-b";
      server.person = who;
      server.reach = "down";
      phone.returned();
      expect(app.offline.cover.get()).toBe(true);
      await tick(2_000);
      expect(app.offline.cover.get()).toBe(true);
      expect([phone.left, phone.records()]).toEqual([0, []]);
      expect(drafts).not.toContain(false);

      server.reach = "up";
      server.title = "read again";
      await tick(20_000);
      expect(app.offline.cover.get()).toBe(false);
      expect(phone.left).toBe(emptied);
      expect(drafts.includes(false)).toBe(who === LEE);
      expect(spot(app)).toBe("read again");
      expect(app.profile.getCurrentResult().data?.profile.discord_id).toBe(who);
      stop();
    },
  );

  it("a server that fails to say who is here neither empties nor uncovers", async () => {
    const app = await open();
    phone.marker = "marker-of-b";
    for (const path of ["profile", "player", "player/games/g1"])
      server.refusals.set(`/api/${path}`, () => refuse(503));
    phone.returned();
    await tick(2_000);
    expect(app.offline.cover.get()).toBe(true);
    expect(phone.left).toBe(0);
  });

  it("a refused session empties the page it was covered for", async () => {
    const app = await open();
    phone.marker = undefined;
    for (const path of ["profile", "player", "player/games/g1"])
      server.refusals.set(`/api/${path}`, () => refuse(401));
    phone.returned();
    expect(app.offline.cover.get()).toBe(true);
    await tick(1);
    expect(app.offline.cover.get()).toBe(false);
    expect(phone.left).toBe(1);
    expect(drawn(app.home).data).toBeUndefined();
  });

  it("nothing of the first person comes back when a read is given up", async () => {
    const app = await open();
    phone.marker = "marker-of-b";
    server.person = LEE;
    server.title = "of the second person";
    phone.returned();
    // The lists go with the page, and take the server and its reads along for a moment.
    const stops = app.client.getQueryCache().subscribe(({ query, type }) => {
      if (type !== "updated" || query.queryKey[0] === "workshop") return;
      if (query.state.data === undefined) app.close();
    });
    await tick(1);
    stops();
    const memory = app.client
      .getQueryCache()
      .getAll()
      .map(({ state }) => state.data);
    expect(JSON.stringify(memory)).not.toContain(KIM);
    expect(JSON.stringify(memory)).not.toContain('"first"');
    expect(app.offline.cover.get()).toBe(false);
  });

  it("a page that stops asking who it is does not stay covered", async () => {
    const app = await open();
    phone.marker = "marker-of-b";
    server.reach = "hanging";
    phone.returned();
    await tick(1);
    expect(app.offline.cover.get()).toBe(true);
    app.close();
    await tick(1);
    expect(app.offline.cover.get()).toBe(false);
    expect(phone.left).toBe(1);
  });

  it("a page that was read without a marker is covered when one appears", async () => {
    phone.marker = undefined;
    const app = await open();
    expect(spot(app)).toBe("first");
    phone.marker = "marker-of-b";
    server.person = LEE;
    server.title = "of the second person";
    phone.returned();
    expect(app.offline.cover.get()).toBe(true);
    await tick(1);
    expect(app.offline.cover.get()).toBe(false);
    expect(phone.left).toBe(1);
    await tick(REMOUNT);
    expect(spot(app)).toBe("of the second person");
  });

  it.each([
    ["with it", KIM],
    ["with somebody else", LEE],
  ])(
    "a first answer asked without a marker is shown once it is known whether one came %s",
    async (_, who) => {
      phone.marker = undefined;
      const late = later<Response>();
      const first = Response.json(
        reply(new URL(`https://x.example/api/profile?guild=${ICE}`)),
      );
      const { client, offline } = phone.tab();
      const profile = new QueryObserver<{ profile: { discord_id: string } }>(
        client,
        { ...(profileQuery(ICE) as object), retry: false } as never,
      );
      const seen = new Set<string | undefined>();
      const stop = profile.subscribe(({ data }) => {
        if (!offline.cover.get()) seen.add(data?.profile.discord_id);
      });
      vi.mocked(fetch).mockImplementationOnce(() => late.promise);
      void profile.refetch();
      await tick(1);
      phone.marker = "marker-of-b";
      server.person = who;
      late.resolve(first);
      await tick(1);
      seen.delete(undefined);
      expect([...seen]).toEqual([who]);
      expect(offline.cover.get()).toBe(false);
      stop();
    },
  );

  it("a page opened from the phone knows the same person again", async () => {
    (await open()).close();
    server.reach = "down";
    const app = await open();
    await tick(2_000);
    server.reach = "up";
    phone.marker = "marker-again";
    const shown: boolean[] = [];
    app.home.subscribe(({ data }) => shown.push(!!data));
    phone.returned();
    expect(app.offline.cover.get()).toBe(true);
    await tick(20_000);
    expect(app.offline.cover.get()).toBe(false);
    expect(new Set(shown)).toEqual(new Set([true]));
  });

  it.each([
    ["signed out", undefined, "down"],
    ["signed out and the next one in", "marker-of-b", "down"],
    ["signed out and the next one in", "marker-of-b", "hanging"],
    ["signed out and the next one in", "marker-of-b", "up"],
  ] as const)(
    "a second tab forgets the person who %s in the first (%s, %s)",
    async (_, marker, reach) => {
      const [one, two] = [await open(), await open()];
      // A Rally page nobody has open any more, and one that is.
      for (const id of ["g1", "g9"])
        two.client.setQueryData(["workshop", ICE, "gameday-game", id], KIM);
      const rally = look<string>(two.tab, {
        queryKey: ["workshop", ICE, "gameday-game", "g1"],
        staleTime: Number.POSITIVE_INFINITY,
        queryFn: () => new Promise(() => {}),
      } as { queryKey: readonly unknown[] });
      const stop = rally.subscribe(() => {});
      phone.marker = undefined;
      await one.offline.signedOut();
      one.close();
      phone.marker = marker;
      server.person = LEE;
      server.title = "of the second person";
      server.reach = reach;
      phone.returned();
      await tick(2_000);
      // Without an answer nobody knows whose page it is: it stays, out of sight.
      expect(two.offline.cover.get()).toBe(reach !== "up");
      if (reach !== "up") return stop();
      const memory = JSON.stringify(
        two.client
          .getQueryCache()
          .getAll()
          .map(({ state }) => state.data ?? null),
      );
      expect(memory).not.toContain(KIM);
      expect(memory).not.toContain("first");
      expect(spot(two)).toBe("of the second person");
      stop();
    },
  );

  /** Like Rally's game, it keeps nothing and never goes through the store's `answer`. */
  const unsaved = {
    queryKey: ["workshop", ICE, "rally-game", "g1"],
    queryFn: async () => (await request(`/api/player?guild=${ICE}`)).json(),
  };

  it.each([
    ["a kept read", homeQuery(ICE), "/api/player"],
    ["a read that keeps nothing", unsaved, "/api/player"],
  ])(
    "%s asked without a marker is never drawn under the next person",
    async (_, read, path) => {
      phone.marker = undefined;
      server.title = "of the first person";
      const late = later<Response>();
      const lateProfile = later<Response>();
      const old = Response.json(
        reply(new URL(`https://x.example${path}?guild=${ICE}`)),
      );
      const fallback = vi.mocked(fetch).getMockImplementation() as typeof fetch;
      const held = new Map([
        [path, late.promise],
        ["/api/profile", lateProfile.promise],
      ]);
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        const { pathname } = new URL(String(input));
        const answer = held.get(pathname);
        held.delete(pathname);
        return answer ?? fallback(input, init);
      });
      const tab = phone.tab();
      const profile = look(tab, profileQuery(ICE));
      const seen: string[] = [];
      const watched = look(tab, read);
      const stops = [
        profile.subscribe(() => {}),
        // Heard as a screen hears it: after the turn, with what there is by then.
        watched.subscribe(
          notifyManager.batchCalls(() => {
            if (!tab.offline.cover.get())
              seen.push(JSON.stringify(drawn(watched).data ?? null));
          }),
        ),
      ];
      await tick(1);
      phone.marker = "marker-of-b";
      server.person = LEE;
      server.title = "of the second person";
      late.resolve(old);
      await tick(REMOUNT);
      expect(seen.join()).not.toContain("of the first person");
      expect(JSON.stringify(drawn(watched).data)).toContain(
        "of the second person",
      );
      for (const stop of stops) stop();
    },
  );

  it("a first visit without a marker asks for each read one extra time", async () => {
    phone.marker = undefined;
    const fallback = vi.mocked(fetch).getMockImplementation() as typeof fetch;
    // Every read is on its way before the first answer brings the cookie.
    const cookie = later<void>();
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const answer = await fallback(input, init);
      await cookie.promise;
      phone.marker = "marker-of-a";
      return answer;
    });
    const tab = phone.tab();
    const stops = [
      serversQuery(true),
      profileQuery(ICE),
      homeQuery(ICE),
      gameQuery(ICE, "g1"),
      {
        queryKey: ["workshop", ICE, "rally-game", "g2"],
        queryFn: async () =>
          (await request(`/api/player/games/g2?guild=${ICE}`)).json(),
      },
    ].map((read) => look(tab, read).subscribe(() => {}));
    await tick(1);
    cookie.resolve();
    await tick(REMOUNT);
    await tick(60_000);
    const times = new Map<string, number>();
    for (const path of server.asked)
      times.set(path, (times.get(path) ?? 0) + 1);
    expect([...times.values()]).toEqual([2, 2, 2, 2, 2]);
    for (const stop of stops) stop();
  });

  it("an answer for the last session is not shown in this one", async () => {
    const app = await open();
    const late = later<Response>();
    const answer = Response.json(
      reply(new URL(`https://x.example/api/player?guild=${ICE}`)),
    );
    vi.mocked(fetch).mockImplementationOnce(() => late.promise);
    void app.home.refetch();
    await tick(1);
    phone.marker = "marker-of-b";
    server.person = LEE;
    server.title = "of the second person";
    late.resolve(answer);
    await tick(REMOUNT);
    expect(spot(app)).toBe("of the second person");
  });

  it("a refusal of the last session takes nothing from this one", async () => {
    const old = await open();
    const late = later<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => late.promise);
    void old.profile.refetch();
    const rally = later<never>();
    old.client.setQueryData(["workshop", ICE, "gameday-game", "g1"], 1);
    const stop = new QueryObserver(old.client, {
      queryKey: ["workshop", ICE, "gameday-game", "g1"],
      retry: false,
      staleTime: 0,
      meta: { team: () => "purple" },
      queryFn: () =>
        old.offline.marker() === "marker-of-b"
          ? new Promise(() => {})
          : rally.promise,
    }).subscribe(() => {});
    await tick(1);
    phone.marker = "marker-of-b";
    server.person = LEE;
    const next = await open();
    waiting(LEE);
    const saved = phone.records().length;
    late.resolve(refuse(403, "No.", "not-captain"));
    rally.reject(denial(403, "not-captain"));
    await tick(1);
    expect(phone.queue).toHaveLength(3);
    expect(phone.records().length).toBeGreaterThanOrEqual(saved);
    expect(next.profile.getCurrentResult().data?.profile.discord_id).toBe(LEE);
    stop();
  });

  it("a third person who signs in while the first one's data goes keeps theirs", async () => {
    const CAM = "200000000000000003";
    const first = await open();
    server.refusals.set("/api/player", () => refuse(401));
    void first.home.refetch();
    await tick(1);
    first.close();
    server.refusals.clear();
    phone.marker = "marker-of-b";
    server.person = LEE;
    const other = phone.tab();
    phone.onDevice = () => {
      phone.marker = "marker-of-c";
      server.person = CAM;
      other.offline.person.confirm(CAM, "marker-of-c", ICE);
      phone.queue.push({ server: ICE, team: "blue", who: CAM });
    };
    const second = await open();
    expect(other.offline.held()?.marker).toBe("marker-of-c");
    expect(phone.queue).toEqual([{ server: ICE, team: "blue", who: CAM }]);
    expect(phone.removed).toEqual(["files", "device"]);
    expect(second.profile.getCurrentResult().data?.profile.discord_id).toBe(
      CAM,
    );
  });

  it("a game kept before the teams were listed goes when its team is not listed", async () => {
    const tab = phone.tab();
    const stops = [
      look(tab, profileQuery(ICE)),
      look(tab, gameQuery(ICE, "g1")),
    ].map((read) => read.subscribe(() => {}));
    await tick(1);
    for (const stop of stops) stop();
    expect(keys()).toContainEqual([ICE, "player", "game", "g1"]);
    server.teams = ["purple"];
    (await open(phone.tab(), ICE, false)).close();
    expect(keys()).not.toContainEqual([ICE, "player", "game", "g1"]);
  });

  it("a game still on its way when the teams are first listed is kept only for a listed team", async () => {
    for (const [teams, listed] of [
      [["blue"], true],
      [["purple"], false],
    ] as const) {
      phone = testPhone();
      server.teams = [...teams];
      const held = later<Response>();
      server.refusals.set("/api/player/games/g1", () => held.promise as never);
      const tab = phone.tab();
      const stops = [
        look(tab, profileQuery(ICE)),
        look(tab, gameQuery(ICE, "g1")),
        look(tab, homeQuery(ICE)),
      ].map((read) => read.subscribe(() => {}));
      await tick(1);
      expect(keys()).toContainEqual([ICE, "player", "home"]);
      const game = reply(new URL(`https://x/api/player/games/g1?guild=${ICE}`));
      server.refusals.clear();
      held.resolve(Response.json(game));
      await tick(1);
      expect(
        keys().some((key) => key.at(-1) === "g1"),
        `${teams}`,
      ).toBe(listed);
      for (const stop of stops) stop();
    }
  });

  it("a late profile answer leaves what the next person queued", async () => {
    const held = later<Response>();
    server.refusals.set("/api/profile", () => held.promise as never);
    const stop = look(phone.tab(), profileQuery(ICE)).subscribe(() => {});
    await tick(1);
    phone.marker = "marker-of-b";
    const theirs = { server: ICE, team: "blue", who: LEE };
    phone.queue.push(theirs);
    const late = reply(new URL(`https://x/api/profile?guild=${ICE}`));
    server.refusals.clear();
    server.person = LEE;
    held.resolve(Response.json(late));
    await tick(1);
    expect(phone.queue).toEqual([theirs]);
    stop();
  });

  it("a team the person is no longer on takes all that holds its data", async () => {
    const app = await open();
    const other = look(app.tab, gameQuery(ICE, "purple1"));
    const plans = look(app.tab, scheduleQuery(ICE, {}));
    const stops = [other, plans].map((read) => read.subscribe(() => {}));
    await tick(1);
    app.close();
    for (const stop of stops) stop();
    waiting();
    server.teams = ["purple"];
    const next = await open(phone.tab(), ICE, false);
    expect(keys()).toEqual([
      [true],
      [ICE, "profile", "self"],
      [ICE, "player", "game", "purple1"],
      [ICE, "player", "home"],
    ]);
    // The answers alone are gone: only a refusal takes unsent changes.
    expect(phone.queue).toHaveLength(3);
    next.close();
  });

  it.each(["not-member", "not-captain"])(
    "a person who is not confirmed takes nobody's changes when refused with %s",
    async (code) => {
      // Somebody else's session ended with changes waiting.
      (await open()).close();
      waiting();
      phone.marker = "marker-of-b";
      server.person = LEE;
      for (const path of [
        "/api/profile",
        "/api/player",
        "/api/player/games/g1",
      ])
        server.refusals.set(path, () => refuse(403, "No.", code));
      const app = await open();
      await tick(1);
      expect(drawn(app.profile).data).toBeUndefined();
      expect(phone.queue).toHaveLength(3);
      app.close();
    },
  );

  it("a lost server takes its own answers and changes along", async () => {
    const app = await open();
    app.close();
    (await open(phone.tab(), MAPLE)).close();
    waiting();
    server.refusals.set("/api/profile", () => refuse(403, "No.", "not-member"));
    const later = phone.tab();
    const profile = look(later, profileQuery(ICE));
    const stop = profile.subscribe(() => {});
    await tick(1);
    expect(profile.getCurrentResult().data).toBeUndefined();
    expect(new Set(phone.records().map(({ server }) => server))).toEqual(
      new Set([undefined, MAPLE]),
    );
    expect(phone.queue).toMatchObject([{ server: MAPLE, team: "red" }]);
    stop();
  });

  it("a server that is missing from the person's list loses its answers and keeps its changes", async () => {
    (await open()).close();
    (await open(phone.tab(), MAPLE)).close();
    waiting();
    server.servers = [MAPLE];
    const list = look(phone.tab(), serversQuery(true));
    const stop = list.subscribe(() => {});
    await tick(1);
    expect(phone.records().some(({ server }) => server === ICE)).toBe(false);
    expect(phone.records().some(({ server }) => server === MAPLE)).toBe(true);
    // Somebody who has just joined can be missing for a moment.
    expect(phone.queue).toHaveLength(3);
    stop();
  });

  it("a server the person may not use just now keeps its answers and changes", async () => {
    (await open()).close();
    (await open(phone.tab(), MAPLE)).close();
    waiting();
    const before = phone.records().length;
    server.servers = [MAPLE];
    server.paused = [ICE];
    const list = look(phone.tab(), serversQuery(true));
    const stop = list.subscribe(() => {});
    await tick(1);
    expect(list.getCurrentResult().data).toMatchObject({
      servers: [{ id: MAPLE }],
    });
    expect(phone.records()).toHaveLength(before);
    expect(phone.queue).toHaveLength(3);
    stop();
  });

  it("a lost team takes its games, what may name its players and its changes", async () => {
    const app = await open();
    const other = look(app.tab, gameQuery(ICE, "purple1"));
    const plans = look(app.tab, scheduleQuery(ICE, {}));
    const stops = [other.subscribe(() => {}), plans.subscribe(() => {})];
    await tick(1);
    waiting();
    server.refusals.set("/api/player/games/g1", () =>
      refuse(403, "No.", "not-captain"),
    );
    void app.game.refetch();
    await tick(1);
    expect(keys()).toEqual([
      [true],
      [ICE, "profile", "self"],
      [ICE, "player", "game", "purple1"],
    ]);
    expect(phone.queue).toMatchObject([
      { server: ICE, team: "purple" },
      { server: MAPLE, team: "red" },
    ]);
    for (const stop of stops) stop();
  });

  it.each([
    ["was on the page", "not-captain", true, ["purple"]],
    ["was never shown", "not-captain", false, ["blue", "purple"]],
    ["is gone while the team stays", "unknown-game", true, ["blue", "purple"]],
  ])(
    "a refused read that keeps nothing drops its team's changes when it %s",
    async (_, code, shown, left) => {
      const app = await open();
      waiting();
      const queryKey = ["workshop", ICE, "rally-game", "g1"];
      const stop = new QueryObserver(app.client, {
        queryKey,
        retry: false,
        staleTime: 0,
        ...(shown && { initialData: { teamId: "blue" } }),
        meta: {
          team: (data) => (data as { teamId: string } | undefined)?.teamId,
        },
        queryFn: () =>
          Promise.reject(denial(code === "unknown-game" ? 404 : 403, code)),
      }).subscribe(() => {});
      await tick(1);
      expect(
        phone.queue.filter((op) => op.server === ICE).map(({ team }) => team),
      ).toEqual(left);
      stop();
    },
  );

  it("a game that was taken down takes its own page and nothing else of its team", async () => {
    const app = await open();
    const other = look(app.tab, gameQuery(ICE, "g2"));
    const stop = other.subscribe(() => {});
    await tick(1);
    waiting();
    const before = keys();
    server.refusals.set("/api/player/games/g1", () =>
      refuse(404, "Not found.", "unknown-game"),
    );
    void app.game.refetch();
    await tick(1);
    expect(before.some((key) => key.includes("g2"))).toBe(true);
    expect(keys()).toEqual(before.filter((key) => !key.includes("g1")));
    expect(phone.queue).toHaveLength(3);
    stop();
  });

  it("another role in the server drops what the old one read", async () => {
    (await open()).close();
    server.manager = true;
    const tab = phone.tab();
    const profile = look(tab, profileQuery(ICE));
    const stop = profile.subscribe(() => {});
    await tick(1);
    expect(keys()).toEqual([[true], [ICE, "profile", "self"]]);
    stop();
  });

  it("blocking somebody drops what names people", async () => {
    const app = await open();
    waiting();
    await app.offline.blocked(ICE);
    expect(keys()).toEqual([[true], [ICE, "profile", "self"]]);
    expect(phone.queue).toHaveLength(3);
  });

  it.each([
    ["a stale page", () => refuse(403, "This page is out of date.")],
    [
      "a page of the network",
      () => new Response("<h1>Hi</h1>", { status: 403 }),
    ],
    ["another sign-in on the way", () => new Response("", { status: 401 })],
    ["a missing page in between", () => new Response("", { status: 404 })],
    ["too many requests", () => refuse(429)],
    ["a server that is down", () => refuse(503)],
    ["Teams switched off", () => refuse(403, "Teams are off.", "teams-off"), 1],
    ["a time-out in Discord", () => refuse(403, "Wait.", "timed-out"), 1],
    ["screening in Discord", () => refuse(403, "Join.", "screening"), 1],
    ["a refusal without a code", () => refuse(403), 1],
    ["a missing page without a code", () => refuse(404), 1],
    ["a code of a later server", () => refuse(403, "Later.", "later"), 1],
    [
      "a missing page with such a code",
      () => refuse(404, "Later.", "later"),
      1,
    ],
  ] as [string, () => Response, 1?][])(
    "%s wipes nothing",
    async (_, response, hidden) => {
      const app = await open();
      waiting();
      const before = phone.records().length;
      server.refusals.set("/api/player", response);
      server.refusals.set("/api/profile", response);
      void app.home.refetch();
      void app.profile.refetch();
      app.client.setQueryData(["workshop", ICE, "gameday-game", "g1"], 1);
      const rally = new QueryObserver<unknown>(app.client, {
        queryKey: ["workshop", ICE, "gameday-game", "g1"],
        retry: false,
        staleTime: 0,
        meta: { team: () => "blue" },
        queryFn: async () => (await request("/api/player")).json(),
      });
      const stop = rally.subscribe(() => {});
      await tick(1);
      stop();
      // Access that may come back hides what was read; anything else leaves it.
      expect(spot(app)).toBe(hidden ? undefined : "first");
      expect(rally.getCurrentResult().data).toEqual(hidden ? undefined : 1);
      expect(phone.records()).toHaveLength(before);
      expect(phone.queue).toHaveLength(3);
    },
  );

  it.each([
    ["a server that fails", () => refuse(500), true],
    ["a server that is down", () => refuse(503), true],
    ["a time-out on the way", () => refuse(408), false],
  ])("%s says whether there is a signal", async (_, response, on) => {
    const app = await open();
    server.refusals.set("/api/player", response);
    void app.home.refetch();
    await tick(1);
    expect(app.offline.signal.get().on).toBe(on);
  });

  it("takes everything saved when a part cannot be taken out alone", async () => {
    const app = await open();
    phone.broken = true;
    await app.offline.blocked(ICE);
    expect(app.offline.person.holder()).toBeUndefined();
    expect(phone.shelves.size).toBe(0);
  });
});

describe("two tabs", () => {
  it("share one store", async () => {
    const [one, two] = [await open(), await open()];
    expect(phone.shelves.size).toBe(1);
    server.title = "second";
    void one.home.refetch();
    await tick(1);
    server.reach = "down";
    one.close();
    two.close();
    expect(spot(await open())).toBe("second");
  });

  it("save nothing that was asked for before the other one signed out", async () => {
    const [one, two] = [await open(), await open()];
    let answer = () => {};
    vi.mocked(fetch).mockImplementationOnce(
      async (input) =>
        new Promise((resolve) => {
          answer = () => resolve(Response.json(reply(new URL(String(input)))));
        }),
    );
    void two.home.refetch();
    await tick(1);
    phone.marker = undefined;
    await one.offline.signedOut();
    answer();
    await tick(2_000);
    expect(phone.records()).toEqual([]);
    expect(phone.notes.size).toBe(0);
  });
});

describe("fetching ahead", () => {
  const games = (get: Get) =>
    Promise.all([
      get(gameQuery(ICE, "g1"), { next: true }),
      get(gameQuery(ICE, "g2")),
      get(gameQuery(ICE, "g3")),
    ]);
  const run = (tab: Tab, metered = false) =>
    fill(tab.client, games, { metered, now: Date.now() });

  it("keeps reads nobody opened, at most every ten minutes", async () => {
    const app = await open();
    server.asked = [];
    await run(app.tab);
    // The open page has just read the first one.
    expect(server.asked).toEqual([
      "/api/player/games/g2",
      "/api/player/games/g3",
    ]);
    await run(app.tab);
    expect(server.asked).toHaveLength(2);
    await tick(10 * 60_000);
    await run(app.tab);
    expect(server.asked.length).toBeGreaterThan(4);
    server.reach = "down";
    const later = look(phone.tab(), gameQuery(ICE, "g3"));
    const stop = later.subscribe(() => {});
    await tick(1);
    expect(later.getCurrentResult().isSuccess).toBe(true);
    stop();
  });

  it("takes only the next game on a metered connection", async () => {
    const app = await open();
    app.close();
    await tick(10 * 60_000);
    server.asked = [];
    await run(app.tab, true);
    expect(server.asked).toEqual(["/api/player/games/g1"]);
  });

  it("asks for two at a time, and stops without a signal", async () => {
    const app = await open();
    app.close();
    server.reach = "hanging";
    server.asked = [];
    void run(app.tab);
    await tick(1);
    expect(server.asked).toHaveLength(2);
    await tick(20_000);
    expect(server.asked.filter((path) => path.includes("games"))).toHaveLength(
      2,
    );
    expect(app.offline.held()?.filledAt).toBeUndefined();
  });

  it("does nothing for nobody", async () => {
    await run(phone.tab());
    expect(server.asked).toEqual([]);
  });
});

it("an error of ours is told apart from any other", async () => {
  const app = phone.tab();
  for (const code of ["not-member", "not-captain", "rally-seat", "not-yours"])
    expect(app.offline.isLost(denial(403, code))).toBe(true);
  expect(app.offline.isLost(denial(404, "unknown-game"))).toBe(true);
  for (const status of [403, 404])
    expect(app.offline.isLost(denial(status))).toBe(false);
  expect(app.offline.isLost(new TypeError("Failed to fetch"))).toBe(false);
});

describe("what else is on the phone", () => {
  it("a read that keeps nothing is enough to notice another session", async () => {
    const app = await open();
    phone.marker = "marker-of-b";
    server.person = LEE;
    await app.client.fetchQuery({ queryKey: ["plain"], queryFn: () => 1 });
    await tick(REMOUNT);
    expect(drawn(app.profile).data).toMatchObject({
      profile: { discord_id: LEE },
    });
    app.close();
  });

  it("whose changes wait stays noted when an earlier person is forgotten", () => {
    const notes = new Map<string, string>();
    const person = createPerson({
      notes: () => ({
        getItem: (name) => notes.get(name) ?? null,
        setItem: (name, value) => void notes.set(name, value),
        removeItem: (name) => void notes.delete(name),
      }),
      marker: () => "marker-of-b",
      now: () => Date.now(),
    });
    person.confirm(KIM, "marker-of-a");
    const earlier = person.sender();
    person.confirm(LEE, "marker-of-b");
    person.forgetSender(earlier);
    person.forget();
    expect(person.isOther(KIM)).toBe(true);
  });

  it("an answer that ended and is on no page goes on the way back", async () => {
    const app = await open();
    app.close();
    app.client.clear();
    expect(keys()).toContainEqual([ICE, "player", "game", "g1"]);
    vi.setSystemTime(START + 2 * DAY);
    phone.returned();
    await tick(1);
    expect(keys()).not.toContainEqual([ICE, "player", "game", "g1"]);
  });

  it("an answer written while another tab signed out does not stay", async () => {
    const other = phone.tab();
    const app = await open(phone.tab(), ICE, false);
    phone.onPut = () => {
      phone.onPut = () => undefined;
      return other.offline.signedOut();
    };
    const stop = look(app.tab, gameQuery(ICE, "g1")).subscribe(() => {});
    await tick(1);
    expect(phone.records()).toEqual([]);
    stop();
    app.close();
  });
});

describe("the apps on the phone", () => {
  /** Opens My apps on a new page, after the person was confirmed by their profile. */
  async function chooser(confirm = false) {
    const tab = phone.tab();
    if (confirm) await open(tab);
    const apps = look<{ apps: { id: string }[] }>(tab, myAppsQuery());
    const stop = apps.subscribe(() => {});
    await tick(2_000);
    return {
      ...tab,
      stop,
      ids: () => apps.getCurrentResult().data?.apps.map(({ id }) => id),
    };
  }

  it("stand in when the server fails, with the time they were saved", async () => {
    await chooser(true);
    server.refusals.set("/api/apps", () => refuse(503));
    const app = await chooser();
    expect(app.ids()).toEqual(["player", "gameday"]);
    expect(app.offline.signal.get().savedAt).toBeLessThan(Date.now());
  });

  it("are not shown to somebody who signed out", async () => {
    const before = await chooser(true);
    phone.marker = undefined;
    await before.offline.signedOut();
    server.reach = "down";
    expect((await chooser()).ids()).toBeUndefined();
  });

  it("lose what was taken away with the server's first answer, for good", async () => {
    await chooser(true);
    server.apps = ["player"];
    expect((await chooser()).ids()).toEqual(["player"]);
    server.reach = "down";
    expect((await chooser()).ids()).toEqual(["player"]);
  });

  it("are never shown to the next person on the phone", async () => {
    await chooser(true);
    phone.marker = "marker-of-b";
    server.person = LEE;
    server.reach = "down";
    expect((await chooser()).ids()).toBeUndefined();
  });
});
