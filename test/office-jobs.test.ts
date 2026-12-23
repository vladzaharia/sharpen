import { describe, expect, it } from "vitest";
import {
  answeredHere,
  jobCount,
  jobId,
  jobTone,
  officeJobs,
  sourceTeam,
  weekTitle,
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
      "session-posts",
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
    expect(weekTitle(jobs)).toBe("To fix");
  });

  it("counts every league change, shown or not", () => {
    const held = 5;
    const unread = officeJobs({ ...nothing, held });
    expect(unread).toEqual([{ kind: "changes", count: 5, more: false }]);
    const read = officeJobs({
      ...nothing,
      held,
      changes: ["a", "b", "c", "d", "e"].map((id) => change(id)),
    });
    expect(read).toHaveLength(4);
    expect(jobCount(read)).toBe(held);
    expect(new Set(read.map(jobId)).size).toBe(read.length);
  });

  it("only calls a failed source a fault", () => {
    const jobs = officeJobs({
      ...nothing,
      syncs: [source("a", "Retrying"), source("b", "Updated")],
    });
    expect(jobs).toEqual([]);
    expect(weekTitle(jobs)).toBe("Clean sheet");
  });

  it("names a new server's page after what is not set up", () => {
    const jobs = officeJobs({ ...nothing, noTeams: true, noRinks: true });
    expect(weekTitle(jobs)).toBe("To set up");
    expect(
      weekTitle(officeJobs({ ...nothing, noTeams: true, requests: 1 })),
    ).toBe("To fix");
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

  it("says who asked for which hollow, longest waiting first", () => {
    const ask = (hollow_id: string, name: string, created_at: number) => ({
      hollow_id,
      name,
      created_at,
    });
    const jobs = officeJobs({
      ...nothing,
      requests: 6,
      asked: [
        ask("d", "Di", 6000),
        ask("a", "Moe", 3000),
        ask("b", "Lu", 2000),
        ask("a", "Sam", 1000),
        ask("c", "Kit", 4000),
        ask("e", "Ada", 5000),
      ],
    });
    expect(jobs).toEqual([
      {
        kind: "requests",
        count: 2,
        hollow: "a",
        names: ["Sam", "Moe"],
        since: 1000,
      },
      { kind: "requests", count: 1, hollow: "b", names: ["Lu"], since: 2000 },
      { kind: "requests", count: 1, hollow: "c", names: ["Kit"], since: 4000 },
      { kind: "requests", count: 2, more: true },
    ]);
    expect(new Set(jobs.map(jobId)).size).toBe(jobs.length);
    expect(officeJobs({ ...nothing, asked: [] })).toEqual([]);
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
