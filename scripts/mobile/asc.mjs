// Poll only the selected app and build. No unscoped token or account listing.
import { sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";

const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH } = process.env;
const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
async function read(path) {
  const now = Math.floor(Date.now() / 1000);
  const header = encode({ alg: "ES256", typ: "JWT", kid: ASC_KEY_ID });
  const body = encode({
    iss: ASC_ISSUER_ID,
    iat: now - 5,
    exp: now + 180,
    aud: "appstoreconnect-v1",
    scope: [`GET ${path}`],
  });
  const input = `${header}.${body}`;
  const signature = sign("sha256", Buffer.from(input), {
    key: readFileSync(ASC_KEY_PATH),
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  const response = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
    headers: { Authorization: `Bearer ${input}.${signature}` },
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok)
    throw new Error(`App Store Connect returned ${response.status}`);
  return (await response.json()).data;
}

async function check() {
  const [task, app, code] = process.argv.slice(2);
  if (
    !["check", "wait"].includes(task) ||
    !["Stride", "Rally"].includes(app) ||
    !/^[1-9]\d{0,8}$/.test(code)
  )
    throw new Error("Invalid build selection");
  const bundle = `here.sharpen.${app.toLowerCase()}`;
  const records = await read(`/v1/apps?filter[bundleId]=${bundle}`);
  if (records.length === 0)
    throw new Error(
      `Create the App Store Connect record for ${bundle} before uploading`,
    );
  if (
    records.length !== 1 ||
    records[0].attributes.bundleId !== bundle ||
    !/^\d+$/.test(records[0].id)
  )
    throw new Error("Unexpected App Store Connect record");
  const id = records[0].id;
  for (let attempt = 0; attempt < 90; attempt++) {
    const builds = await read(
      `/v1/builds?filter[app]=${id}&filter[version]=${code}`,
    );
    if (builds.length > 1 || builds.some((b) => b.attributes.version !== code))
      throw new Error("Unexpected build");
    if (task === "check") {
      if (builds.length)
        throw new Error(
          `${app} ${code} already exists. Use a new dispatch for a different release`,
        );
      return;
    }
    const status = builds[0]?.attributes.processingState;
    if (status === "VALID") {
      console.log(`${app} build ${code} passed TestFlight processing`);
      return;
    }
    if (status && status !== "PROCESSING")
      throw new Error(`${app} failed TestFlight processing`);
    await wait(20_000);
  }
  throw new Error(
    `No finished TestFlight processing result for ${app} ${code}`,
  );
}
await check();
