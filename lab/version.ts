import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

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
  "src/team/coaching/places/networks.ts",
  "src/team/coaching/places/report.ts",
  "src/team/coaching/replay-highlights.ts",
  "src/team/coaching/replay-print.ts",
  "src/team/coaching/topics.json",
  "src/team/coaching/weights.ts",
  "video/open-set.json",
  "video/record-versions.json",
  "video/teach/rules.json",
  "video/weights.json",
];

/** What a round is made with. Another version of any of it is another program, and an open round ends. */
const teaching = ["round.py", "rules.py", "rules.json", "judge.py", "parts"];
const git = (...args: string[]) =>
  execFileSync("git", args, {
    cwd: `${import.meta.dirname}/..`,
    encoding: "utf8",
  });

/** The teaching program of this release, empty while there is none, and the form of its lessons in each part. */
export function teach() {
  const forms = Object.fromEntries(
    ["numbers", "puck"].map((part) => {
      const path = `${import.meta.dirname}/../video/teach/parts/${part}.py`;
      if (!existsSync(path)) return [part, 0];
      const [, form] =
        /^FORM[^=\n]*= *(\d+)/m.exec(readFileSync(path, "utf8")) ?? [];
      if (!form) throw new Error(`No FORM in ${path}`);
      return [part, Number(form)];
    }),
  );
  const paths = teaching.map((path) => `video/teach/${path}`);
  const whole = Object.values(forms).every(Boolean);
  const listed = whole ? git("ls-tree", "-r", "HEAD", ...paths) : "";
  return {
    program: listed && createHash("sha256").update(listed).digest("hex"),
    forms,
  };
}

// One name for all that decides how the store works: its folder, what it takes in, and the film program.
export function version() {
  const paths = ["lab", "video/teach", ...taken];
  const trees = git("rev-parse", ...paths.map((path) => `HEAD:${path}`));
  return createHash("sha256")
    .update(trees + (process.env.HONE_PACKAGE || ""))
    .digest("hex");
}

if (import.meta.main) console.log(version());
