import { describe, expect, it } from "vitest";
import {
  arrange,
  follow,
  type Job,
  nextOf,
  openOf,
  placeOf,
} from "../packages/ui/src/stack-state";

const tonight: Job = { id: "tonight", pinned: true };
const sub: Job = { id: "sub" };
const reply: Job = { id: "reply" };
const goal: Job = { id: "goal" };
const jobs = [tonight, sub, reply, goal];
const ids = (list: Job[]) => list.map(({ id }) => id);

describe("the order in a stack", () => {
  it("puts the open job on top and keeps the rest in rank", () => {
    expect(ids(arrange([sub, reply, goal], "goal"))).toEqual([
      "goal",
      "sub",
      "reply",
    ]);
  });
  it("keeps a pinned job above the open one", () => {
    expect(ids(arrange(jobs, "goal"))).toEqual([
      "tonight",
      "goal",
      "sub",
      "reply",
    ]);
    expect(ids(arrange(jobs, "tonight"))).toEqual(ids(jobs));
  });
  it("lists every job in rank while all are shut", () => {
    expect(ids(arrange(jobs, null))).toEqual(ids(jobs));
    expect(placeOf({ jobs, open: null }, "sub").form).toBe("stripe");
  });
  it("opens the first job that is not pinned next", () => {
    expect(nextOf(jobs)).toBe("sub");
    expect(nextOf([tonight])).toBe("tonight");
    expect(nextOf([])).toBeNull();
  });
  it("opens the next one for a wish that is gone, and nothing for none", () => {
    expect(openOf(jobs, "gone")).toBe("sub");
    expect(openOf(jobs, null)).toBeNull();
    expect(openOf([], "gone")).toBeNull();
  });
  it("leaves the only job pressable while it is shut", () => {
    expect(placeOf({ jobs: [sub], open: null }, "sub").only).toBe(false);
  });
  it("knows the two ends and the only one", () => {
    expect(placeOf({ jobs, open: "tonight" }, "goal")).toEqual({
      form: "shut",
      first: false,
      last: true,
      only: false,
    });
    expect(placeOf({ jobs: [sub], open: "sub" }, "sub")).toEqual({
      form: "open",
      first: true,
      last: true,
      only: true,
    });
  });
});

describe("a change in a stack", () => {
  const start = follow(null, jobs, "sub");

  it("begins without a move", () => {
    expect(start).toMatchObject({ turn: 0, gone: [], open: "sub" });
  });
  it("is none when the same jobs come again", () => {
    const again = follow(
      start,
      jobs.map((job) => ({ ...job })),
      "sub",
    );
    expect(again.turn).toBe(0);
    expect(again.jobs).not.toBe(start.jobs);
  });
  it("changes the line when the open job is done", () => {
    const next = follow(start, [tonight, reply, goal], "sub");
    expect(next.open).toBe("reply");
    expect(next.gone).toMatchObject([
      { job: sub, how: "line", place: { form: "open", first: false } },
    ]);
  });
  it("fades what somebody else took away, and any job that waited", () => {
    expect(
      follow(start, [tonight, reply, goal], "sub", "withdrawn").gone,
    ).toMatchObject([{ how: "fade" }]);
    expect(follow(start, [tonight, sub, goal], "sub").gone).toMatchObject([
      { job: reply, how: "fade" },
    ]);
  });
  it("lets go at once of what was still leaving", () => {
    const one = follow(start, [tonight, reply, goal], "sub");
    const two = follow(one, [tonight, goal], "reply");
    expect(two.gone.map(({ job }) => job.id)).toEqual(["reply"]);
    const back = follow(two, jobs, "sub");
    expect(back.gone).toEqual([]);
    expect(ids(back.jobs)).toEqual(["tonight", "sub", "reply", "goal"]);
  });
  it("keeps the stand-in of a wish that is gone", () => {
    const rest = [tonight, reply, goal];
    const next = follow(start, rest, "sub");
    const later = follow(
      next,
      [tonight, { id: "ice" }, ...rest.slice(1)],
      "sub",
    );
    expect(later.open).toBe("reply");
    expect(follow(later, [tonight, goal], "sub").open).toBe("goal");
  });
  it("ends with nothing", () => {
    const last = follow(follow(null, [sub], "sub"), [], "sub");
    expect(last).toMatchObject({ jobs: [], open: null });
    expect(last.gone).toHaveLength(1);
  });
});
