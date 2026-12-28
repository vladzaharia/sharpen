// The stock rulebooks' vectors are too large for the Worker's program: they go out as one
// asset of its own, named by what is in it, which the server reads on the first question.
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";

const contents = await readFile("src/team/rules/books/vectors.json");
const hash = createHash("sha256").update(contents).digest("hex").slice(0, 8);
const name = `rule-vectors-${hash}.json`;
await mkdir("public/assets", { recursive: true });
await mkdir("web/generated", { recursive: true });
for (const old of await readdir("public/assets"))
  if (/^rule-vectors-[\da-f]{8}\.json$/.test(old) && old !== name)
    await rm(`public/assets/${old}`);
await writeFile(`public/assets/${name}`, contents);
const file = "web/generated/rule-vectors.json";
const data = JSON.stringify({ path: `/assets/${name}` });
if ((await readFile(file, "utf8").catch(() => null)) !== data)
  await writeFile(file, data);
