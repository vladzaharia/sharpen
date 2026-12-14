import { sign } from "node:crypto";
import { readFileSync } from "node:fs";
import certificates from "../../src/native-certificates.json" with {
  type: "json",
};
import { buildRead, distribute, selectRelease } from "./testflight.mjs";

const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH, APPLE_TEAM_ID } = process.env;
const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

const writes = {
  POST: /^\/v1\/(?:betaBuildLocalizations|betaAppReviewSubmissions|builds\/[A-Za-z0-9-]+\/relationships\/betaGroups)$/,
  PATCH: /^\/v1\/(?:betaBuildLocalizations|buildBetaDetails)\/[A-Za-z0-9-]+$/,
};
const [task, app, code, version] = process.argv.slice(2);
async function request(method, path, payload) {
  if (
    !path.startsWith("/v1/") ||
    (method !== "GET" && (task !== "distribute" || !writes[method]?.test(path)))
  )
    throw new Error("Unexpected App Store Connect operation");
  const now = Math.floor(Date.now() / 1000);
  // Apple supports scope only on reads. Sign each permitted write separately.
  const header = encode({ alg: "ES256", typ: "JWT", kid: ASC_KEY_ID });
  const body = encode({
    iss: ASC_ISSUER_ID,
    iat: now - 5,
    exp: now + 180,
    aud: "appstoreconnect-v1",
    ...(method === "GET" && { scope: [`GET ${path}`] }),
  });
  const input = `${header}.${body}`;
  const signature = sign("sha256", Buffer.from(input), {
    key: readFileSync(ASC_KEY_PATH),
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  const response = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${input}.${signature}`,
      ...(payload && { "Content-Type": "application/json" }),
    },
    body: payload ? JSON.stringify(payload) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const codes = (await response.json().catch(() => null))?.errors
      ?.map((e) => e.code)
      .filter((c) => /^[A-Z0-9._-]+$/.test(c))
      .join(", ");
    throw new Error(
      `App Store Connect returned ${response.status} on ${method} ${path.split("?")[0]}${codes ? ` (${codes})` : ""}`,
    );
  }
  return response.status === 204 ? null : response.json();
}

if (
  !["check", "inspect", "distribute"].includes(task) ||
  !ASC_KEY_ID ||
  !ASC_ISSUER_ID ||
  !ASC_KEY_PATH ||
  APPLE_TEAM_ID !== certificates.appleTeam
)
  throw new Error("Invalid TestFlight request or unexpected team");
const selection = await selectRelease(request, app, code, version);
if (task === "distribute") {
  await distribute(request, selection);
} else {
  const build = await buildRead(request, selection);
  if (task === "check" && build)
    throw new Error(
      `${app} ${code} already exists. Use a new dispatch for a different release`,
    );
  if (task === "inspect") {
    if (!build || build.processing)
      throw new Error("Build is missing or still processing");
    const { inside, outside, review, notify, assigned, automatic } = build;
    console.log(app, version, code, {
      inside,
      outside,
      review,
      notify,
      assigned,
      automatic,
      notesMatch: build.localization?.attributes.whatsNew === selection.notes,
    });
  }
}
