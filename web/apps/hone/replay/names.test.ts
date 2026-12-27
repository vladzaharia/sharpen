import { describe, expect, it, vi } from "vitest";
import type { ReadReplay } from "./context";
import { answers, namesIn, rowOf, spansIn } from "./names";

const names = namesIn([
  ["a", 3, "Dolo"],
  ["a", 30, "Hitch"],
]);
const reader = (body: unknown, ok = true) =>
  vi.fn<ReadReplay>(async () =>
    Response.json(body, { status: ok ? 200 : 404 }),
  );

describe("Names of our own people", () => {
  it("are asked for once a game", async () => {
    const read = reader(names);
    const ask = answers(read);
    const query = { record: "names", more: 1 };
    await Promise.all([ask("g", query), ask("g", query)]);
    await ask("g", query);
    expect(read).toHaveBeenCalledTimes(1);
    await ask("h", query);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("are asked for again after a failure", async () => {
    const read = reader(null, false);
    const ask = answers(read);
    await expect(ask("g", { record: "names" })).rejects.toThrow();
    await expect(ask("g", { record: "names" })).rejects.toThrow();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("never fall on the other side's number", () => {
    expect(rowOf(names, { side: "a", number: 3 })?.[2]).toBe("Dolo");
    expect(rowOf(names, { side: "b", number: 3 })).toBeUndefined();
    expect(rowOf(names, { side: "a", number: null })).toBeUndefined();
    expect(rowOf(names, { side: "a", number: 9 })).toBeUndefined();
  });

  it("are nobody's when the answer is empty or out of form", () => {
    expect(rowOf(namesIn([]), { side: "a", number: 3 })).toBeUndefined();
    expect(namesIn([["c", 3, "Dolo"]])).toEqual([]);
    expect(namesIn({ error: "Unavailable." })).toEqual([]);
  });
});

describe("A teammate's shifts", () => {
  const query = { record: "mate", side: "a", number: 9 };

  it("are asked for once, an empty answer too", async () => {
    const read = reader([]);
    const ask = answers(read);
    expect(spansIn(await ask("g", query))).toEqual([]);
    expect(spansIn(await ask("g", query))).toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]?.[1]).toEqual(query);
  });

  it("are none when the answer is out of form", () => {
    const span = { shift: 1, from: 2, to: 9 };
    expect(spansIn([span])).toEqual([span]);
    expect(spansIn([{ shift: 1, from: "2", to: 9 }])).toEqual([]);
    expect(spansIn({ error: "Unavailable." })).toEqual([]);
  });
});
