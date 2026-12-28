// Holds video/record-versions.json to the code that makes a game's record: a
// change to it needs a yes or a no to a raise. The fingerprint and the count of
// raises are one line, so two branches that both change the code meet in a merge
// conflict, and a raise that is gone is seen.
//
//   node scripts/record-versions.mjs                               check
//   node scripts/record-versions.mjs no "<reason>"                 stored films stay
//   node scripts/record-versions.mjs <part> "<gain>" [shape]       raise a part
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const list = new URL("video/record-versions.json", root);
// The programs around the record, which write nothing into it.
const around =
  /^video\/processor\/(__main__|asks|citations|report|saving|server)\.py$/;
// What pins the programs and weights the record is made with.
const pinned = [
  "video/Dockerfile",
  "video/places/own/parts.txt",
  "video/places/own/requirements.txt",
  "video/vision/requirements.txt",
  "video/weights.json",
];

const making = ["video/vision", "video/processor"]
  .flatMap((folder) =>
    readdirSync(new URL(folder, root), { recursive: true }).map(
      (name) => `${folder}/${name}`,
    ),
  )
  .filter((file) => /\.(py|json|onnx)$/.test(file) && !around.test(file))
  .concat(pinned)
  .sort();
const hash = createHash("sha256");
for (const file of making) {
  const bytes = readFileSync(new URL(file, root));
  hash.update(`${file}\n${bytes.length}\n`).update(bytes);
}

const parts = ["places", "puck", "answers", "skeletons"];
const versions = JSON.parse(readFileSync(list, "utf8"));
const counts = () => parts.map((part) => versions[part].length);
const made = () => `${hash.copy().digest("hex").slice(0, 16)}:${counts()}`;
// As many raises as were last written, or more.
const kept = versions.made.split(":")[1]?.split(",").map(Number) ?? [];
const gone = parts.filter((part, n) => versions[part].length < kept[n]);
if (gone.length) {
  console.error(
    `A raise of ${gone.join(", ")} is gone from video/record-versions.json: put it back.`,
  );
  process.exit(1);
}

const [answer, words, shape] = process.argv.slice(2);
const how = `node scripts/record-versions.mjs no "<reason>", or node scripts/record-versions.mjs <${parts.join("|")}> "<measured gain>" [picture shape]`;
const oneLine = (text) => !!text?.trim() && !text.includes("\n");

if (!answer) {
  if (versions.made !== made() || (versions.no && !oneLine(versions.no))) {
    console.error(
      `The code that makes a game's record changed: decide whether stored films read again would gain, then run ${how} (after a merge where both sides raised a part, keep both raises).`,
    );
    process.exit(1);
  }
} else {
  if (![...parts, "no"].includes(answer) || !oneLine(words)) {
    console.error(`Run ${how}`);
    process.exit(1);
  }
  if (answer === "no") versions.no = words;
  else {
    delete versions.no;
    versions[answer].push({ gain: words, ...(shape && { shape }) });
  }
  const { made: _, no, ...raises } = versions;
  writeFileSync(
    list,
    `${JSON.stringify({ made: made(), no, ...raises }, null, 2)}\n`,
  );
}
