import { describe, expect, it } from "vitest";
import {
  answeredHere,
  gameName,
  jobCount,
  jobId,
  jobTone,
  officeJobs,
  readsOf,
  sourceTeam,
  weekFact,
  weekGroup,
} from "../web/apps/office/jobs";

const nothing: Parameters<typeof officeJobs>[0] = {
  ringsUnknown: false,
  unavailable: [],
  syncs: [],
  games: [],
  failedPanels: 0,
  held: 0,
  requests: 0,
  lowRings: 0,
  noTeams: false,
  noSessions: false,
  noRinks: false,
};
const change = (id: string, kind = "edited") => ({ id, kind, field: "time" });
const source = (id: string, status: "Failed" | "Retrying" | "Updated") => ({
  id,
  status,
  name: "Ice Owls",
  task: "Schedule",
  latest: undefined,
  attempts: [],
});

describe("What waits in Front Office", () => {
  it("puts what is broken before what waits for an answer", () => {
    const jobs = officeJobs({
      ...nothing,
      lowRings: 2,
      requests: 1,
      held: 1,
      changes: [change("a")],
      failedPanels: 1,
      unavailable: ["sharpening"],
      syncs: [source('["owls","schedule"]', "Failed")],
      ringsUnknown: true,
    });
    expect(jobs.map((job) => job.kind)).toEqual([
      "rings-unknown",
      "unavailable",
      "sync",
      "booking-panel",
      "change",
      "requests",
      "rings",
    ]);
    expect(jobs.map(jobTone)).toEqual([
      "error",
      "error",
      "error",
      "error",
      "warning",
      "warning",
      "warning",
    ]);
    expect(jobs[2]).toMatchObject({ team: "owls" });
    expect(weekFact(jobs, "read")).toBe(`${jobCount(jobs)} to fix`);
  });

  it("counts rows, and keeps every league change in them", () => {
    const held = 5;
    const unread = officeJobs({ ...nothing, held });
    expect(unread).toEqual([{ kind: "changes", count: 5, more: false }]);
    const read = officeJobs({
      ...nothing,
      held,
      changes: ["a", "b", "c", "d", "e"].map((id) => change(id)),
    });
    expect(read).toHaveLength(4);
    expect(jobCount(read)).toBe(read.length);
    expect(
      read.reduce(
        (sum, job) => sum + (job.kind === "changes" ? job.count : 1),
        0,
      ),
    ).toBe(held);
    expect(new Set(read.map(jobId)).size).toBe(read.length);
  });

  it("only calls a failed source a fault", () => {
    const jobs = officeJobs({
      ...nothing,
      syncs: [source("a", "Retrying"), source("b", "Updated")],
    });
    expect(jobs).toEqual([]);
    expect(weekFact(jobs, "read")).toBe("Nothing to fix");
  });

  it("says how much of a new server is not set up", () => {
    const jobs = officeJobs({ ...nothing, noTeams: true, noRinks: true });
    expect(weekFact(jobs, "read")).toBe("2 to set up");
    expect(
      weekFact(officeJobs({ ...nothing, noTeams: true, requests: 1 }), "read"),
    ).toBe("2 to fix");
  });

  it("says setup is unfinished, after what waits for an answer", () => {
    const unfinished = [{ module: "sharpening" as const, steps: 2 }];
    const jobs = officeJobs({ ...nothing, unfinished, requests: 1 });
    expect(jobs.map(jobId)).toEqual(["requests", "setup sharpening"]);
    expect(weekFact(officeJobs({ ...nothing, unfinished }), "read")).toBe(
      "1 to set up",
    );
  });

  it("leaves cancelling, merging and taking off a team to the League page", () => {
    expect(answeredHere(change("a"))).toBe(true);
    for (const kind of ["missing", "adopt", "roster_removed"])
      expect(answeredHere(change("a", kind))).toBe(false);
  });

  it("reads the team out of a source and leaves other sources alone", () => {
    expect(sourceTeam('["owls","results"]')).toBe("owls");
    expect(sourceTeam("members")).toBeUndefined();
    expect(sourceTeam('["pack","source","rinks"]')).toBeUndefined();
  });

  it("asks for players to review by name, and only when there are some", () => {
    const [job, ...rest] = officeJobs({
      ...nothing,
      requests: 1,
      review: ["Jane Doe", "Theo Brandt"],
    });
    expect(job).toEqual({ kind: "review", names: ["Jane Doe", "Theo Brandt"] });
    expect(rest.map((next) => next.kind)).toEqual(["requests"]);
    expect(officeJobs({ ...nothing, review: [] })).toEqual([]);
  });

  it("keeps every hollow request in one row, longest waiting first", () => {
    const jobs = officeJobs({
      ...nothing,
      requests: 4,
      asked: [
        { name: "Di", created_at: 6000 },
        { name: "Moe", created_at: 3000 },
        { name: "Sam", created_at: 1000 },
        { name: "Moe", created_at: 4000 },
      ],
    });
    expect(jobs).toEqual([
      {
        kind: "requests",
        count: 4,
        names: ["Sam", "Moe", "Di"],
        since: 1000,
      },
    ]);
    expect(officeJobs({ ...nothing, asked: [] })).toEqual([]);
  });

  it("gives the booking panel and each failed session a row of their own", () => {
    const session = (id: string) => ({ id, startsAt: 1, description: "" });
    const jobs = officeJobs({
      ...nothing,
      failedPanels: 1,
      sessions: [session("a"), session("b")],
    });
    expect(jobs.map(jobId)).toEqual([
      "booking-panel",
      "session a",
      "session b",
    ]);
    expect(jobs.map(jobTone)).toEqual(["error", "error", "error"]);
  });

  it("asks for missing scores in one row and for each team's channel in its own", () => {
    const game = { id: "g", teamId: "t", opponent: "Wolves", startsAt: 1 };
    const jobs = officeJobs({
      ...nothing,
      unscored: [game, { ...game, id: "h" }],
      noChannel: [{ id: "t", name: "Ice Owls" }],
    });
    expect(jobs.map(jobId)).toEqual(["result", "channel t"]);
    expect(jobs.map(jobTone)).toEqual(["warning", "warning"]);
  });

  it("only counts requests when the read may have left some out", () => {
    const asked = Array.from({ length: 200 }, (_, at) => ({
      hollow_id: "a",
      name: "Moe",
      created_at: at,
    }));
    expect(officeJobs({ ...nothing, requests: 240, asked })).toEqual([
      { kind: "requests", count: 240 },
    ]);
  });
});

describe("What Front Office says before it knows", () => {
  const read = { isPending: false, isError: false };
  const pending = { isPending: true, isError: false };
  const failed = { isPending: false, isError: true };

  it("has nothing to fix only once every read of this person has answered", () => {
    expect(weekFact([], readsOf([read, false]))).toBe("Nothing to fix");
    expect(readsOf([read, pending, failed])).toBe("reading");
    expect(weekFact([], readsOf([read, pending]))).toBeUndefined();
    expect(weekFact([], readsOf([failed, read]))).toBeUndefined();
  });

  it("keeps the sessions of a sharpener who has no team", () => {
    expect(weekGroup(true, 0, true)).toEqual({
      games: false,
      shown: true,
      none: "No sessions this week",
    });
    expect(weekGroup(true, 0, false).shown).toBe(false);
    expect(weekGroup(true, 2, false).none).toBe("No games this week");
  });

  it("names a practice without an opponent", () => {
    expect(gameName("Blue Team", "")).toBe("Blue Team practice");
    expect(gameName("Blue Team", "Owls")).toBe("Blue Team vs Owls");
  });
});
