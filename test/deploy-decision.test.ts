import { describe, expect, it } from "vitest";
import { decide } from "../scripts/deploy-decision.ts";

const a = "a".repeat(40);
const b = "b".repeat(40);
const c = "c".repeat(40);

describe("deploy decision", () => {
  it.each([
    ["live is an ancestor", a, b, "ahead", c, true],
    ["live is the same commit", b, b, "identical", b, false],
    ["live is the same commit, status unreadable", b, b, "", b, false],
    ["live is newer", c, b, "behind", c, false],
    ["histories diverged, run is head", a, b, "diverged", b, true],
    ["histories diverged, run is not head", a, b, "diverged", c, false],
    ["live unknown to the repository, run is head", a, b, "", b, true],
    ["live unknown to the repository, run is not head", a, b, "", c, false],
    ["live unreadable, run is head", "", b, "", b, true],
    ["live unreadable, run is not head", "", b, "", c, false],
    ["live is not a sha, run is not head", "../x", b, "ahead", c, false],
    ["live is short, run is not head", "abc1234", b, "ahead", c, false],
  ])("%s", (_name, live, sha, status, head, deploy) => {
    expect(decide(live, sha, status, head).deploy).toBe(deploy);
  });
});
