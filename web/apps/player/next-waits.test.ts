import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { act, createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearDevice } from "../../apps/device/bridge";
import { ApiError } from "../../client";
import { rememberFor } from "../../shell/memory";
import { honeQuery } from "../hone/data";
import { homeQuery } from "./api";
import { lastJob } from "./jobs";
import { HomePage } from "./next";
import {
  drawnTraining,
  firstRead,
  opening,
  type Reads,
  TRAINING_WAIT_BUSY_MS,
  TRAINING_WAIT_IDLE_MS,
  type Training,
  trainingOf,
  useOpening,
  useReturn,
  useWaited,
  waitForTraining,
} from "./next/opening";
import { markSeen } from "./next/seen";
import type { LastOf } from "./next/stage";
import { useDrillLast } from "./next-basic";
import { useFilmLast } from "./next-plus";

const identity = vi.hoisted(() => ({ now: {} as Record<string, unknown> }));
const server = vi.hoisted(() => ({
  answer: (): unknown => undefined,
  made: undefined as object | undefined,
  home: {} as object,
}));
vi.mock("./api", async (load) => {
  const real = await load<typeof import("./api")>();
  return {
    ...real,
    homeQuery: (guild: string) => ({
      ...real.homeQuery(guild),
      ...server.home,
    }),
  };
});
vi.mock("../../client", async (load) => ({
  ...(await load<object>()),
  get: async () => server.answer(),
}));
vi.mock("./next/opening", async (load) => {
  const real = await load<typeof import("./next/opening")>();
  return {
    ...real,
    useOpening: (reads: Reads) => {
      const made = real.useOpening(reads);
      return server.made ?? made;
    },
  };
});
vi.mock("./next/training", async (load) => ({
  ...(await load<object>()),
  latestFilm: (data: { film?: object } | null) => data?.film,
  filmLook: (film: { name?: string }) => ({ title: film.name }),
  drillLook: (drill: { i: number }) => ({ title: drill.i }),
}));
vi.mock("./next/drill", () => ({
  leadDrill: (data: { drill: number }) => ({ i: data.drill }),
}));
vi.mock("../../ui", async (load) => ({
  ...(await load<object>()),
  Failure: ({ error }: { error: Error }) => `failure: ${error.message}`,
}));
vi.mock("./app", () => ({
  usePlayerIdentity: () => identity.now,
  PlayerPage: ({ children }: { children?: unknown }) => children ?? null,
}));
vi.mock("../../workspace", () => ({
  useWorkspace: () => ({ guild: "g" }),
  scopedSearch: () => ({}),
}));
vi.mock("../../../src/core/module-registry", async (load) => ({
  ...(await load<object>()),
  moduleOn: () => true,
}));
vi.mock("../../shell/next", () => ({
  Next: ({ jobs }: { jobs?: unknown[] }) => (jobs ? "jobs" : "waiting"),
}));
vi.mock("../../offline/signal", async (load) => ({
  ...(await load<object>()),
  useSignal: () => ({ on: true }),
}));
vi.mock("../../shell/styles", () => ({ Styles: () => null }));
vi.mock("./next/stage", () => ({
  StrideNext: ({ last }: { last?: { job: { kind: string } } }) =>
    `next:${last?.job.kind ?? "nothing"}`,
}));
vi.mock("./join", () => ({ Join: () => "join" }));

const home = {
  guildId: "g",
  hero: null,
  stream: [],
  sharpening: [],
  teams: [{ id: "t" }],
  now: 1_800_000_000,
  serverClock: 1_800_000_000,
  timeZone: "America/Los_Angeles",
};
const me = {
  guildId: "g",
  kind: "skater",
  registered: true,
  personId: "p",
  teams: [{ id: "t", hone: true }],
};

const draw = (client: QueryClient) =>
  renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(HomePage)),
  );

describe("Next before its reads are in", () => {
  it("waits for the drill instead of drawing a clean sheet", () => {
    const client = new QueryClient();
    client.setQueryData(homeQuery("g").queryKey, home as never);
    identity.now = { data: me, isLoading: false };
    expect(draw(client)).toBe("waiting");
  });

  it("waits for me instead of offering to join a team", () => {
    const client = new QueryClient();
    client.setQueryData(homeQuery("g").queryKey, {
      ...home,
      teams: [],
    } as never);
    identity.now = { data: undefined, isLoading: true };
    expect(draw(client)).toBe("waiting");
  });

  it("asks nothing of a team without training", () => {
    const client = new QueryClient();
    client.setQueryData(homeQuery("g").queryKey, home as never);
    client.setQueryData(honeQuery("g", "t", false).queryKey, {} as never);
    identity.now = {
      data: { ...me, teams: [{ id: "t", hone: false }] },
      isLoading: false,
    };
    expect(draw(client)).toBe("next:nothing");
  });
});

const last = (kind: "film" | "drill"): LastOf => ({
  job: lastJob(kind, "t"),
  draw: () => createElement("div") as never,
});
const film = last("film");
const drill = last("drill");

const orders = <T>(rest: T[]): T[][] =>
  rest.length
    ? rest.flatMap((first) =>
        orders(rest.filter((other) => other !== first)).map((tail) => [
          first,
          ...tail,
        ]),
      )
    : [[]];

/** The reads as the page sees them once some have landed. `file` is the drill's catalogue. */
function reads(
  landed: Set<string>,
  busy: boolean,
  has: "film" | "drill" | "none",
): Reads {
  const person = landed.has("me");
  const films = !landed.has("training")
    ? undefined
    : has === "film"
      ? film
      : null;
  const drills = !landed.has("training")
    ? undefined
    : has === "none"
      ? null
      : landed.has("file")
        ? drill
        : undefined;
  return {
    person,
    join: false,
    busy,
    training: trainingOf(films, drills),
  };
}

describe("the order the reads land in", () => {
  const all = ["home", "me", "training", "file"];

  it.each([true, false])(
    "draws once, whatever lands first (a game: %s)",
    (busy) => {
      for (const has of ["film", "drill", "none"] as const)
        for (const order of orders(all)) {
          const landed = new Set<string>();
          const drawn = order.flatMap((read) => {
            landed.add(read);
            if (!landed.has("home")) return [];
            const now = opening(reads(landed, busy, has), 0);
            return now ? [now.training?.job.kind ?? "nothing"] : [];
          });
          expect(drawn[0], `${has}: ${order.join()}`).toBe(
            has === "none" ? "nothing" : has,
          );
          expect(new Set(drawn).size).toBe(1);
        }
    },
  );

  it.each([
    [true, TRAINING_WAIT_BUSY_MS],
    [false, TRAINING_WAIT_IDLE_MS],
  ])("gives up on training in time (a game: %s)", (busy, limit) => {
    vi.useFakeTimers();
    let waited = 0;
    const stop = waitForTraining((ms) => {
      waited = ms;
    });
    const late = reads(new Set(["home", "me"]), busy, "drill");
    vi.advanceTimersByTime(limit - 1);
    expect(opening(late, waited)).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(opening(late, waited)).toMatchObject({ training: null });
    stop();
    vi.useRealTimers();
  });

  it("gives up on me in time, with no job and no team", () => {
    const late = reads(new Set(["home"]), false, "none");
    expect(opening(late, TRAINING_WAIT_IDLE_MS - 1)).toBeUndefined();
    expect(opening(late, TRAINING_WAIT_IDLE_MS)).toMatchObject({
      join: false,
      training: null,
    });
  });

  it("keeps the job it drew, and drops film that was taken away", () => {
    const newer = { ...drill };
    expect(drawnTraining(null, film, drill, "t")).toBeUndefined();
    expect(drawnTraining(drill, film, newer, "t")).toBe(newer);
    expect(drawnTraining(film, undefined, drill, "t")).toBe(film);
    expect(drawnTraining(film, null, drill, "t")).toBeUndefined();
    expect(drawnTraining(film, null, drill, "t", true)).toBe(drill);
  });
});

/** A hook on a real root. It draws nothing, so React asks a page for very little. */
const later = setTimeout;

function Probe<With>({
  given,
  use,
  tell,
}: {
  given: With;
  use: (given: With) => unknown;
  tell: (now: unknown) => void;
}) {
  tell(use(given));
  return null;
}

async function mount<Value, With>(use: (given: With) => Value, first: With) {
  const nothing = () => {};
  vi.stubGlobal("window", { HTMLIFrameElement: class {} });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot({
    nodeType: 1,
    tagName: "DIV",
    nodeName: "DIV",
    namespaceURI: "http://www.w3.org/1999/xhtml",
    addEventListener: nothing,
    ownerDocument: { nodeType: 9, addEventListener: nothing },
  } as unknown as Element);
  const client = new QueryClient();
  const seen = { now: undefined as Value | undefined, client };
  /** A read may land between two turns: only a turn answers to act, and each draws anew. */
  const within = async (work: () => Promise<unknown>) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    await act(async () => {
      await work();
    });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
  };
  const render = async (given: With) => {
    for (let turn = 0; turn < 4; turn++)
      await within(async () => {
        root.render(
          createElement(
            QueryClientProvider,
            { client },
            createElement(Probe<With>, {
              given,
              use,
              tell: (now: unknown) => {
                seen.now = now as Value;
              },
            }),
          ),
        );
        for (let i = 0; i < 10; i++)
          await new Promise((done) => later(done, 0));
      });
  };
  await render(first);
  return {
    seen,
    render,
    /** What coming back to the tab does. */
    again: async () => {
      await within(() => client.refetchQueries());
      await render(first);
    },
  };
}

const hub = { guildId: "g", team: "t", plus: true, hone: true };
const title = (training: Training) =>
  training && (training.draw(training.job, {} as never) as any).props.title;
const shift = { name: "shift", session: { date: "2030-01-06" } };
const fail = (status: number) => () => {
  throw new ApiError("no", status);
};

afterEach(() => {
  server.made = undefined;
  server.home = {};
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

describe("what was drawn stays", () => {
  it("keeps the film through a read that fails, not through a refusal", async () => {
    server.answer = () => ({ ...hub, film: shift });
    const page = await mount(() => useFilmLast("t", "p", false), null);
    expect(title(page.seen.now)).toBe("shift");
    server.answer = fail(503);
    await page.again();
    expect(title(page.seen.now)).toBe("shift");
    server.answer = fail(403);
    await page.again();
    expect(page.seen.now).toBeNull();
    server.answer = fail(503);
    await page.again();
    expect(page.seen.now).toBeNull();
  });

  it("takes a film marked seen off, back on Undo, and shows a newer one", async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
      removeItem: (key: string) => kept.delete(key),
    });
    let date = "2030-01-06";
    server.answer = () => ({ ...hub, film: { session: { date } } });
    const page = await mount(() => useFilmLast("t", "p", false), null);
    expect(page.seen.now).not.toBeNull();
    const undo = markSeen("t", date);
    await page.render(null);
    expect(page.seen.now).toBeNull();
    undo();
    await page.render(null);
    expect(page.seen.now).not.toBeNull();
    // A read that only failed brings nothing back either.
    const answer = server.answer;
    server.answer = fail(503);
    await page.again();
    expect(page.seen.now).not.toBeNull();
    markSeen("t", date);
    await page.render(null);
    expect(page.seen.now).toBeNull();
    server.answer = answer;
    date = "2030-01-13";
    await page.again();
    expect(page.seen.now).not.toBeNull();
  });

  it("undoes a seen film in the server it was marked in", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
      removeItem: (key: string) => kept.delete(key),
    });
    const undo = markSeen("t", "2030-01-06");
    const [marked] = kept.keys();
    rememberFor("another server");
    markSeen("t", "2030-01-06");
    expect(kept.size).toBe(2);
    undo();
    expect([...kept.keys()]).not.toContain(marked);
    expect(kept.size).toBe(1);
  });

  it("drops the film when Hone+ is gone", async () => {
    server.answer = () => ({ ...hub, film: shift });
    const page = await mount(() => useFilmLast("t", "p", false), null);
    server.answer = () => ({ ...hub, plus: false });
    await page.again();
    expect(page.seen.now).toBeNull();
  });

  it("keeps the first drill when the training is read again", async () => {
    server.answer = () => ({ ...hub, drill: 1 });
    const page = await mount(() => useDrillLast("t", false, false), null);
    await vi.waitFor(async () => {
      await page.render(null);
      expect(title(page.seen.now)).toBe(1);
    });
    server.answer = () => ({ ...hub, drill: 2 });
    await page.again();
    expect(title(page.seen.now)).toBe(1);
  });

  it("stays as decided when reads land after the limit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const late: Reads = {
      person: true,
      join: false,
      busy: true,
      training: undefined,
    };
    const page = await mount(useOpening, late);
    vi.advanceTimersByTime(TRAINING_WAIT_BUSY_MS);
    await page.render(late);
    expect(page.seen.now).toMatchObject({ training: null });
    await page.render({ ...late, training: film });
    expect(page.seen.now).toMatchObject({ training: null });
    vi.useRealTimers();
  });

  it("waits for the first read only, also when it failed", async () => {
    const never = () => new Promise(() => {});
    server.answer = never;
    const page = await mount(() => {
      const read = useQuery({
        queryKey: ["last"],
        queryFn: () => server.answer(),
        retry: false,
      });
      return { loads: read.isLoading, waits: firstRead(read) };
    }, null);
    expect(page.seen.now).toEqual({ loads: true, waits: true });
    await page.seen.client.cancelQueries();
    server.answer = fail(503);
    await page.again();
    server.answer = never;
    void page.seen.client.refetchQueries();
    await page.render(null);
    expect(page.seen.now).toEqual({ loads: true, waits: false });
  });

  it("counts the wait from when the page has something to show", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const page = await mount(useWaited, false as boolean);
    vi.advanceTimersByTime(TRAINING_WAIT_BUSY_MS);
    await page.render(false);
    expect(page.seen.now).toBe(false);
    await page.render(true);
    expect(page.seen.now).toBe(false);
    vi.advanceTimersByTime(TRAINING_WAIT_BUSY_MS);
    await page.render(true);
    expect(page.seen.now).toBe(true);
    vi.useRealTimers();
  });

  it("lets what came late in when the person comes back", async () => {
    const tab = Object.assign(new EventTarget(), { visibilityState: "hidden" });
    vi.stubGlobal("document", tab);
    const page = await mount(
      (known: string | undefined) => {
        const [drawn, setDrawn] = useState<{ known?: string }>();
        if (!drawn) setDrawn({ known });
        useReturn(setDrawn);
        return drawn?.known;
      },
      undefined as string | undefined,
    );
    await page.render("duties");
    expect(page.seen.now).toBeUndefined();
    tab.dispatchEvent(new Event("visibilitychange"));
    await page.render("duties");
    expect(page.seen.now).toBeUndefined();
    tab.visibilityState = "visible";
    tab.dispatchEvent(new Event("visibilitychange"));
    await page.render("duties");
    expect(page.seen.now).toBe("duties");
  });
});

describe("Next when a read does not come", () => {
  const withHome = () => {
    const client = new QueryClient();
    client.setQueryData(homeQuery("g").queryKey, home as never);
    return client;
  };

  it("offers to read the person again after the limit has passed", () => {
    identity.now = {
      isLoading: false,
      failed: new Error("Me failed"),
      retry: () => {},
    };
    server.made = { person: false, join: false, training: null };
    expect(draw(withHome())).toContain("failure: Me failed");
  });

  it("says there is no signal while Home is paused with nothing kept", () => {
    // A read that waits for the network, as one does whose retry is held.
    server.home = { networkMode: "online" };
    onlineManager.setOnline(false);
    identity.now = { data: me, isLoading: false };
    expect(draw(new QueryClient())).toContain('data-scene="offline"');
  });

  it("asks first for this person's own team, until sign-out", async () => {
    const kept = new Map([
      [
        "sharpen-stride-team:g:alice",
        JSON.stringify({ team: "hers", plus: false }),
      ],
    ]);
    vi.stubGlobal("localStorage", {
      get length() {
        return kept.size;
      },
      key: (i: number) => [...kept.keys()][i] ?? null,
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
      removeItem: (key: string) => kept.delete(key),
    });
    identity.now = { isLoading: true };
    const askedFor = (person: string) => {
      rememberFor(`g:${person}`);
      const client = withHome();
      draw(client);
      return client
        .getQueryCache()
        .getAll()
        .some((query) => query.queryKey.includes("hers"));
    };
    expect(askedFor("alice")).toBe(true);
    expect(askedFor("ben")).toBe(false);
    await clearDevice({ signedOut: true });
    expect(askedFor("alice")).toBe(false);
  });
});
