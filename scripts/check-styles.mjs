import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { styleProblems } from "./style-rules.ts";

const root = resolve(import.meta.dirname, "..");
const problems = globSync(["packages/ui/src/*.css", "web/**/*.css"], {
  cwd: root,
  exclude: ["web/generated/**"],
}).flatMap((file) =>
  styleProblems(file, readFileSync(resolve(root, file), "utf8")),
);
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
