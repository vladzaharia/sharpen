// Fails when a TypeScript file under test/ or web/ is in neither tsconfig's program, so typecheck never sees it.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const listed = new Set();
for (const project of ["tsconfig.json", "web/tsconfig.json"]) {
  const out = execFileSync("npx", ["tsc", "-p", project, "--listFilesOnly"], {
    cwd: root,
    encoding: "utf8",
  });
  for (const line of out.split("\n")) if (line) listed.add(resolve(line));
}
const files = execFileSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard", "test", "web"],
  { cwd: root, encoding: "utf8" },
)
  .split("\n")
  .filter((file) => /\.tsx?$/.test(file) && !file.endsWith(".d.ts"));
const missing = files.filter((file) => !listed.has(resolve(root, file)));
if (missing.length) {
  console.error(
    `Not typechecked by any tsconfig:\n${missing.map((file) => `  ${file}`).join("\n")}`,
  );
  process.exit(1);
}
