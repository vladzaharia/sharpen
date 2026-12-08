import { DiscordSDK } from "@discord/embedded-app-sdk";

let sdk;
export async function authorize(applicationId) {
  if (!sdk) {
    const origins = new Set([
      "https://discord.com",
      "https://ptb.discord.com",
      "https://canary.discord.com",
      "https://discordapp.com",
      "https://ptb.discordapp.com",
      "https://canary.discordapp.com",
    ]);
    const source = window.parent.opener ?? window.parent;
    // Narrow the SDK's compatibility allowlist before it parses incoming payloads.
    window.addEventListener(
      "message",
      (event) => {
        if (!origins.has(event.origin) || event.source !== source)
          event.stopImmediatePropagation();
      },
      { capture: true },
    );
    sdk = new DiscordSDK(applicationId);
    await sdk.ready();
  }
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
