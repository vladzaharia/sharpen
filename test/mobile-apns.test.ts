import { expect, it, vi } from "vitest";
import { activityConfigured, sendActivity } from "../src/mobile/apns";
import certificates from "../src/native-certificates.json" with {
  type: "json",
};
import { outbound } from "./setup";

const token = "a01f".repeat(16);
const seconds = () => Math.floor(Date.now() / 1000);
const update = () => ({
  event: "update",
  timestamp: seconds(),
  "content-state": { phase: "dress" },
  "stale-date": seconds() + 300,
});

async function signingKey(kid = "TESTKEY123") {
  const { publicKey, privateKey } = (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const der = await crypto.subtle.exportKey("pkcs8", privateKey);
  if (!(der instanceof ArrayBuffer)) throw new Error("Expected PKCS#8 bytes");
  const key = btoa(String.fromCharCode(...new Uint8Array(der)));
  return { publicKey, secret: JSON.stringify({ kid, key }) };
}

function authorization(index: number) {
  const headers = new Headers(outbound.mock.calls[index]?.[1]?.headers);
  return headers.get("authorization") ?? "";
}

async function verify(index: number, publicKey: CryptoKey, kid: string) {
  const bearer = authorization(index);
  expect(bearer).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  const [header = "", claims = "", signature = ""] = bearer.slice(7).split(".");
  const decode = (text: string) =>
    atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  expect(JSON.parse(decode(header))).toEqual({ alg: "ES256", kid });
  expect(JSON.parse(decode(claims))).toEqual({
    iss: certificates.appleTeam,
    iat: seconds(),
  });
  const bytes = Uint8Array.from(decode(signature), (char) =>
    char.charCodeAt(0),
  );
  expect(bytes).toHaveLength(64);
  expect(
    await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      bytes,
      new TextEncoder().encode(`${header}.${claims}`),
    ),
  ).toBe(true);
}

it("signs silent production updates and immediate ends with the matching app key", async () => {
  const stride = await signingKey();
  const rally = await signingKey("TESTKEY456");
  const env = {
    STRIDE_ACTIVITY_KEY: stride.secret,
    RALLY_ACTIVITY_KEY: rally.secret,
  };
  outbound.mockImplementation(async () => new Response(null));
  const aps = update();
  const end = { event: "end", timestamp: seconds(), "content-state": {} };
  expect(
    await sendActivity(env, "player", token, {
      ...aps,
      alert: "ignored",
      sound: "default",
      badge: 1,
    }),
  ).toBe("sent");
  expect(
    await sendActivity(env, "gameday", token, {
      ...end,
      "dismissal-date": seconds() + 3600,
    }),
  ).toBe("sent");
  expect(outbound).toHaveBeenCalledTimes(2);
  for (const [index, [url, init]] of outbound.mock.calls.entries()) {
    expect(url).toBe(`https://api.push.apple.com/3/device/${token}`);
    expect(init).toMatchObject({ method: "POST", redirect: "manual" });
    expect(init?.signal).toBeDefined();
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
      authorization: authorization(index),
      "content-type": "application/json",
      "apns-push-type": "liveactivity",
      "apns-topic":
        index === 0
          ? "here.sharpen.stride.push-type.liveactivity"
          : "here.sharpen.rally.push-type.liveactivity",
      "apns-priority": index === 0 ? "5" : "10",
      "apns-expiration": "0",
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      aps: index === 0 ? aps : { ...end, "dismissal-date": seconds() - 1 },
    });
  }
  await verify(0, stride.publicKey, "TESTKEY123");
  await verify(1, rally.publicKey, "TESTKEY456");
});

it("coalesces signing across simultaneous devices, renews before expiry and handles key replacement", async () => {
  const stride = await signingKey();
  const env = { STRIDE_ACTIVITY_KEY: stride.secret };
  outbound.mockImplementation(async () => new Response(null));
  const send = (device = token) =>
    sendActivity(env, "player", device, update());
  expect(await Promise.all([send(), send(token.repeat(2))])).toEqual([
    "sent",
    "sent",
  ]);
  expect(authorization(0)).toBe(authorization(1));
  vi.advanceTimersByTime(45 * 60000);
  expect(await send()).toBe("sent");
  expect(authorization(2)).toBe(authorization(0));
  vi.advanceTimersByTime(10 * 60000);
  expect(await send()).toBe("sent");
  expect(authorization(3)).not.toBe(authorization(0));
  await verify(3, stride.publicKey, "TESTKEY123");
  const replacement = await signingKey();
  env.STRIDE_ACTIVITY_KEY = replacement.secret;
  expect(await send()).toBe("sent");
  await verify(4, replacement.publicKey, "TESTKEY123");
});

it("keeps registration while signing is unavailable and never falls back to another app", async () => {
  const env = { STRIDE_ACTIVITY_KEY: (await signingKey()).secret };
  expect(activityConfigured(env, "player")).toBe(true);
  expect(activityConfigured(env, "gameday")).toBe(false);
  expect(await sendActivity(env, "gameday", token, update())).toBe("retry");
  for (const secret of [
    "",
    "{",
    "null",
    '{"kid":"TESTKEY123","key":"!"}',
    env.STRIDE_ACTIVITY_KEY.replace("TESTKEY123", "bad"),
  ]) {
    const bad = { STRIDE_ACTIVITY_KEY: secret };
    expect(activityConfigured(bad, "player")).toBe(false);
    expect(await sendActivity(bad, "player", token, update())).toBe("retry");
  }
  const badDer = JSON.stringify({
    kid: "TESTKEY123",
    key: btoa("0".repeat(100)),
  });
  expect(
    await sendActivity(
      { STRIDE_ACTIVITY_KEY: badDer },
      "player",
      token,
      update(),
    ),
  ).toBe("retry");
  expect(outbound).not.toHaveBeenCalled();
});

it("blocks invalid paths, push-to-start, stale updates and oversized UTF-8 payloads before fetch", async () => {
  const env = { STRIDE_ACTIVITY_KEY: (await signingKey()).secret };
  for (const device of [
    "",
    "odd",
    "abc",
    "../other",
    `${token}?debug`,
    `${token}/`,
    `${token}\n`,
  ]) {
    expect(await sendActivity(env, "player", device, update())).toBe("retire");
  }
  for (const invalid of [
    { event: "start" },
    { timestamp: Date.now() },
    { "stale-date": seconds() },
    { "content-state": null },
    { "content-state": [] },
    { "content-state": { time: 123n } },
    { "content-state": { name: "é".repeat(2048) } },
  ]) {
    expect(
      await sendActivity(env, "player", token, { ...update(), ...invalid }),
    ).toBe("retire");
  }
  expect(outbound).not.toHaveBeenCalled();
});

it("retires permanent errors and leaves transient failures to the scheduler without following redirects", async () => {
  const env = { STRIDE_ACTIVITY_KEY: (await signingKey()).secret };
  const send = () => sendActivity(env, "player", token, update());
  for (const [status, reason, expected] of [
    [400, "BadDeviceToken", "retire"],
    [400, "DeviceTokenNotForTopic", "retire"],
    [403, "Forbidden", "retire"],
    [410, "Unregistered", "retire"],
    [410, "ExpiredToken", "retire"],
    [413, "PayloadTooLarge", "retire"],
    [400, "IdleTimeout", "retry"],
    [403, "InvalidProviderToken", "retry"],
    [429, "TooManyRequests", "retry"],
    [429, "TooManyProviderTokenUpdates", "retry"],
    [500, "InternalServerError", "retry"],
    [503, "ServiceUnavailable", "retry"],
  ] as const) {
    outbound.mockResolvedValueOnce(Response.json({ reason }, { status }));
    expect(await send(), reason).toBe(expected);
  }
  outbound.mockResolvedValueOnce(
    Response.redirect("https://example.invalid", 307),
  );
  expect(await send()).toBe("retry");
  expect(outbound.mock.lastCall?.[1]?.redirect).toBe("manual");
  outbound.mockRejectedValueOnce(new Error(token));
  expect(await send()).toBe("retry");
  expect(
    new Set(outbound.mock.calls.map((_, index) => authorization(index))).size,
  ).toBe(1);
});

it("drops only the expired provider authorization and signs a fresh retry", async () => {
  const stride = await signingKey();
  const env = { STRIDE_ACTIVITY_KEY: stride.secret };
  outbound.mockResolvedValueOnce(
    Response.json({ reason: "ExpiredProviderToken" }, { status: 403 }),
  );
  expect(await sendActivity(env, "player", token, update())).toBe("retry");
  expect(outbound).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(15 * 60000);
  outbound.mockResolvedValueOnce(new Response(null));
  expect(await sendActivity(env, "player", token, update())).toBe("sent");
  expect(authorization(0)).not.toBe(authorization(1));
  await verify(1, stride.publicKey, "TESTKEY123");
});

it("keeps a replacement credential when a delayed expiry arrives for the old key", async () => {
  const first = { STRIDE_ACTIVITY_KEY: (await signingKey()).secret };
  const rotated = { STRIDE_ACTIVITY_KEY: (await signingKey()).secret };
  const send = () => sendActivity(rotated, "player", token, update());
  outbound.mockImplementation(async () => new Response(null));
  outbound.mockImplementationOnce(async () => {
    await send();
    return Response.json({ reason: "ExpiredProviderToken" }, { status: 403 });
  });
  expect(await sendActivity(first, "player", token, update())).toBe("retry");
  expect(await send()).toBe("sent");
  expect(authorization(0)).not.toBe(authorization(1));
  expect(authorization(1)).toBe(authorization(2));
});
