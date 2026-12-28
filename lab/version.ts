import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

// What the store takes in from outside its folder. Its build refuses a file that is missing here.
export const taken = [
  "src/body-stream.ts",
  "src/bytes.ts",
  "src/core/player-paths.ts",
  "src/errors.ts",
  "src/fault.ts",
  "src/hosts.ts",
  "src/origin.ts",
  "src/sha256.ts",
  "src/team/coaching/asks.ts",
  "src/team/coaching/budget-pricing.ts",
  "src/team/coaching/film-limits.ts",
  "src/team/coaching/places/doors.ts",
  "src/team/coaching/places/lease.ts",
  "src/team/coaching/places/report.ts",
  "src/team/coaching/replay-highlights.ts",
  "src/team/coaching/replay-print.ts",
  "src/team/coaching/topics.json",
  "src/team/coaching/weights.ts",
  "video/teach/rules.json",
  "video/weights.json",
];

// One name for all that decides how the store works: its folder, what it takes in, and the film program.
export function version() {
  const trees = execFileSync(
    "git",
    ["rev-parse", ...["lab", ...taken].map((path) => `HEAD:${path}`)],
    { cwd: import.meta.dirname, encoding: "utf8" },
  );
  return createHash("sha256")
    .update(trees + (process.env.HONE_PACKAGE || ""))
    .digest("hex");
}

if (import.meta.main) console.log(version());
