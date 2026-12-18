import { describe, expect, it } from "vitest";
import { decide } from "../scripts/deploy-decision.ts";

const a = "a".repeat(40);
const b = "b".repeat(40);
const c = "c".repeat(40);

describe("deploy decision", () => {
  it.each([
    ["live is an ancestor", a, b, "ahead", c, "deploy"],
    ["live is the same commit", b, b, "identical", b, "verify"],
    ["live is the same commit, status unreadable", b, b, "", b, "verify"],
    ["live is newer", c, b, "behind", c, "skip"],
    ["histories diverged, run is head", a, b, "diverged", b, "deploy"],
    ["histories diverged, run is not head", a, b, "diverged", c, "skip"],
    ["live unknown to the repository, run is head", a, b, "", b, "deploy"],
    ["live unknown to the repository, run is not head", a, b, "", c, "skip"],
    ["live unreadable, run is head", "", b, "", b, "deploy"],
    ["live unreadable, run is not head", "", b, "", c, "skip"],
    ["live is not a sha, run is not head", "../x", b, "ahead", c, "skip"],
    ["live is short, run is not head", "abc1234", b, "ahead", c, "skip"],
  ])("%s", (_name, live, sha, status, head, action) => {
    expect(decide(live, sha, status, head).action).toBe(action);
  });

  it("retries a partial upload even if the Worker already reports this commit", () => {
    expect(decide(b, b, "identical", b, 2).action).toBe("deploy");
    expect(decide(b, b, "", b, 3).action).toBe("deploy");
  });

  it("never replays a partial upload over a newer deployment", () => {
    expect(decide(c, b, "behind", c, 2).action).toBe("skip");
    expect(decide(b, b, "identical", c, 2).action).toBe("verify");
  });
});
