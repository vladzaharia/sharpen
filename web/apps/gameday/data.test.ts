import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ownsQueue } from "../queue-store";
import { todayQuery, useCalendarGames, useGameRead, useHome } from "./data";

const ICE = "100000000000000001";
const KIM = "200000000000000001";
const LEE = "200000000000000002";

const phone = vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example", search: "" });
  return { queue: [] as string[], client: undefined as unknown };
});
// The hooks hand back what they would ask, and the queue of this phone is the one above.
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQuery: (options: unknown) => options,
  useQueryClient: () => phone.client,
}));
vi.mock("../queue", () => ({
  purgeQueues: async (
    guild: string,
    viewer: { discordId: string; personId: string | null },
  ) => {
    phone.queue = phone.queue.filter((name) => ownsQueue(name, guild, viewer));
    return true;
  },
}));

beforeEach(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example", search: "" });
});
afterEach(() => vi.restoreAllMocks());

const viewer = { discordId: KIM, personId: "p1" };
const answer = {
  viewer,
  guildId: ICE,
  now: 1,
  timeZone: "America/Los_Angeles",
  csrf: "token",
  team: { id: "blue" },
  games: [],
  id: "g1",
  teamId: "blue",
};

it.each([
  ["today", () => todayQuery(ICE)],
  [
    "calendar",
    () =>
      useCalendarGames(ICE, "blue", viewer, {
        from: "2030-01-01",
        to: "2030-01-31",
      }),
  ],
  ["home", () => useHome(ICE, "blue")],
  ["game", () => useGameRead(ICE, "g1")],
])("a late %s answer leaves what the next person queued", async (_, read) => {
  let reply = (_: Response) => {};
  const asked = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(
      () => new Promise<Response>((resolve) => (reply = resolve)),
    );
  const client = new QueryClient();
  phone.client = client;
  phone.queue = [];
  const reading = client.fetchQuery(read() as ReturnType<typeof todayQuery>);
  await vi.waitFor(() => expect(asked).toHaveBeenCalled());
  // Somebody else signed in, and made a change, before the answer came.
  const theirs = `sharpen-queue:gameday:${ICE}:${LEE}`;
  phone.queue.push(theirs);
  reply(Response.json(answer));
  await reading;
  expect(phone.queue).toEqual([theirs]);
});
