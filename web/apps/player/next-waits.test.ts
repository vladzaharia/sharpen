import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { honeQuery } from "../hone/data";
import { homeQuery } from "./api";
import { lastJob } from "./jobs";
import { HomePage } from "./next";
import {
  drawnTraining,
  opening,
  type Reads,
  TRAINING_WAIT_BUSY_MS,
  TRAINING_WAIT_IDLE_MS,
  trainingOf,
  waitForTraining,
} from "./next/opening";
import type { LastOf } from "./next/stage";

const identity = vi.hoisted(() => ({ now: {} as Record<string, unknown> }));
vi.mock("./app", () => ({
  usePlayerIdentity: () => identity.now,
  PlayerPage: () => null,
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
    stride: busy,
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

  it("waits for me while it cannot tell which page this is", () => {
    const late = reads(new Set(["home"]), false, "none");
    expect(opening(late, TRAINING_WAIT_IDLE_MS)).toBeUndefined();
  });

  it("keeps the job it drew, and drops film that was taken away", () => {
    const newer = { ...drill };
    expect(drawnTraining(null, film, drill, "t")).toBeUndefined();
    expect(drawnTraining(drill, film, newer, "t")).toBe(newer);
    expect(drawnTraining(film, undefined, drill, "t")).toBe(film);
    expect(drawnTraining(film, null, drill, "t")).toBeUndefined();
  });
});
