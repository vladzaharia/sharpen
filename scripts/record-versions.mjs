// Holds video/record-versions.json to the code that makes a game's record: a
// change to it needs a yes or a no to a raise. The fingerprint is one line, so
// two branches that both change the code meet in a merge conflict.
//
//   node scripts/record-versions.mjs                               check
//   node scripts/record-versions.mjs no                            stored films stay
//   node scripts/record-versions.mjs <part> "<gain>" [shape]       raise a part
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const list = new URL("video/record-versions.json", root);
// The programs around the record, which write nothing into it.
const around =
  /^video\/processor\/(__main__|asks|citations|report|saving|server)\.py$/;

const making = ["video/vision", "video/processor"]
  .flatMap((folder) =>
    readdirSync(new URL(folder, root), { recursive: true }).map(
      (name) => `${folder}/${name}`,
    ),
  )
  .filter((file) => /\.(py|json|onnx)$/.test(file) && !around.test(file))
  .concat("video/weights.json")
  .sort();
const hash = createHash("sha256");
for (const file of making) {
  const bytes = readFileSync(new URL(file, root));
  hash.update(`${file}\n${bytes.length}\n`).update(bytes);
}
const made = hash.digest("hex").slice(0, 16);

const versions = JSON.parse(readFileSync(list, "utf8"));
const [answer, gain, shape] = process.argv.slice(2);
const how = `node scripts/record-versions.mjs no, or node scripts/record-versions.mjs <places|puck|answers|skeletons> "<measured gain>" [picture shape]`;

if (!answer) {
  if (versions.made !== made) {
    console.error(
      `The code that makes a game's record changed: decide whether stored films read again would gain, then run ${how} (after a merge where both sides raised a part, keep both raises).`,
    );
    process.exit(1);
  }
} else {
  if (answer !== "no") {
    if (answer === "made" || !Array.isArray(versions[answer]) || !gain) {
      console.error(`Run ${how}`);
      process.exit(1);
    }
    versions[answer].push({ gain, ...(shape && { shape }) });
  }
  versions.made = made;
  writeFileSync(list, `${JSON.stringify(versions, null, 2)}\n`);
}
