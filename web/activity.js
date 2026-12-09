import { DiscordSDK } from "@discord/embedded-app-sdk";

const READY_TIMEOUT = 10_000;
const origins = new Set([
  "https://discord.com",
  "https://ptb.discord.com",
  "https://canary.discord.com",
  "https://discordapp.com",
  "https://ptb.discordapp.com",
  "https://canary.discordapp.com",
]);
let sdk;
let listening = false;
let connection;
function listen(source) {
  if (listening) return;
  listening = true;
  // Narrow the SDK's compatibility allowlist before it parses incoming payloads.
  window.addEventListener(
    "message",
    (event) => {
      if (!origins.has(event.origin) || event.source !== source)
        event.stopImmediatePropagation();
      else if (sdk) {
        // Pin the verified host before READY allows any authenticated command.
        sdk.sourceOrigin = event.origin;
        try {
          sessionStorage.setItem("sharpen-discord-origin", event.origin);
        } catch {}
      }
    },
    { capture: true },
  );
}
async function handshake(applicationId) {
  const source = window.parent.opener ?? window.parent;
  let parentOrigin;
  let referrer;
  let saved;
  try {
    referrer = new URL(document.referrer).origin;
  } catch {}
  try {
    saved = sessionStorage.getItem("sharpen-discord-origin");
  } catch {}
  parentOrigin = origins.has(referrer)
    ? referrer
    : origins.has(saved)
      ? saved
      : null;
  listen(source);
  const post = () =>
    source.postMessage(
      [
        0,
        {
          v: 1,
          encoding: "json",
          client_id: applicationId,
          frame_id: new URLSearchParams(location.search).get("frame_id"),
          sdk_version: sdk.sdkVersion,
        },
      ],
      sdk.sourceOrigin,
    );
  if (!sdk) {
    const created = new DiscordSDK(applicationId);
    let initialOrigin;
    try {
      initialOrigin = new URL(created.sourceOrigin).origin;
    } catch {}
    sdk = created;
    if (!origins.has(initialOrigin)) {
      // The SDK uses document.referrer, which becomes our own URL after navigation.
      // Repeat only its public handshake; credentials wait for a verified READY.
      sdk.sourceOrigin = parentOrigin || "*";
      post();
    }
  } else {
    // A retry must announce itself again; the SDK only waits for READY.
    if (parentOrigin) sdk.sourceOrigin = parentOrigin;
    post();
  }
  let timer;
  try {
    await Promise.race([
      sdk.ready(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              Object.assign(new Error("Discord did not answer. Try again."), {
                code: "handshake-timeout",
              }),
            ),
          READY_TIMEOUT,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export function connect(applicationId) {
  connection ??= handshake(applicationId).catch((error) => {
    connection = undefined;
    throw error;
  });
  return connection;
}
export async function authorize(applicationId, onStage) {
  await connect(applicationId);
  onStage?.("signing-in");
  const encode = (bytes) =>
    btoa(String.fromCharCode(...bytes))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
  const verifier = encode(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = encode(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    ),
  );
  const { code } = await sdk.commands.authorize({
    client_id: applicationId,
    response_type: "code",
    prompt: "none",
    scope: ["identify"],
    state: encode(crypto.getRandomValues(new Uint8Array(32))),
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  const response = await fetch("/auth/activity", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, verifier }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Discord sign-in failed.");
  await sdk.commands.authenticate({ access_token: result.access_token });
  return {
    session: result.session,
    csrf: result.csrf,
    expires: result.expires,
    guildId: sdk.guildId,
  };
}
export function openExternal(url) {
  return sdk.commands.openExternalLink({ url });
}
