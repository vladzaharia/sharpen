import { describe, expect, it } from "vitest";
import {
  appendOp,
  loadOps,
  MAX_AGE,
  memoryStore,
  removeOp,
} from "../web/apps/queue-store";

const op = (opId: string, at: number) => ({ opId, at, payload: { opId } });

describe("offline queue store logic", () => {
  it("keeps operations in creation order, per queue name", async () => {
    const store = memoryStore();
    await appendOp(store, "a", op("1", 1000));
    await appendOp(store, "a", op("2", 2000));
    await appendOp(store, "b", op("3", 3000));
    expect((await loadOps(store, "a", 3000)).ops.map((o) => o.opId)).toEqual([
      "1",
      "2",
    ]);
    expect((await loadOps(store, "b", 3000)).ops.map((o) => o.opId)).toEqual([
      "3",
    ]);
  });

  it("drops operations older than 48 hours, counts them and saves the rest", async () => {
    const store = memoryStore();
    await store.write("a", [op("old", 0), op("new", MAX_AGE)]);
    const loaded = await loadOps(store, "a", MAX_AGE + 1);
    expect(loaded.expired).toBe(1);
    expect(loaded.ops.map((o) => o.opId)).toEqual(["new"]);
    expect((await store.read("a")).map((o) => o.opId)).toEqual(["new"]);
  });

  it("removes only the sent operation and keeps its own id for replay", async () => {
    const store = memoryStore();
    await appendOp(store, "a", op("1", 1000));
    await appendOp(store, "a", op("2", 1001));
    const rest = await removeOp(store, "a", "1");
    expect(rest.map((o) => o.opId)).toEqual(["2"]);
    expect((await loadOps(store, "a", 1002)).ops[0]?.opId).toBe("2");
  });
});
