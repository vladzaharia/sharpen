import { base64url } from "../bytes";
import certificates from "../native-certificates.json" with { type: "json" };
import { type DeviceApp, deviceKey } from "./model";

type ActivityKeys = {
  STRIDE_ACTIVITY_KEY?: string;
  RALLY_ACTIVITY_KEY?: string;
};
type Delivery = "sent" | "retire" | "retry";
type Credential = {
  kid: string;
  der: Uint8Array<ArrayBuffer>;
  fingerprint: string;
};
const encoder = new TextEncoder();

function credential(env: ActivityKeys, app: DeviceApp): Credential | null {
  const secret =
    app === "player"
      ? env.STRIDE_ACTIVITY_KEY
      : app === "gameday"
        ? env.RALLY_ACTIVITY_KEY
        : undefined;
  if (!secret) return null;
  try {
    const { kid, key } = JSON.parse(secret);
    if (
      typeof kid !== "string" ||
      !/^[A-Z0-9]{10}$/.test(kid) ||
      typeof key !== "string" ||
      !/^[A-Za-z0-9+/]{80,1024}={0,2}$/.test(key)
    )
      return null;
    const der = Uint8Array.from(atob(key), (char) => char.charCodeAt(0));
    // Check the envelope here. Web Crypto validates the curve and key before use.
    if (der[0] !== 0x30) return null;
    return { kid, der, fingerprint: deviceKey(kid, key) };
  } catch {
    return null;
  }
}

export function activityConfigured(env: ActivityKeys, app: DeviceApp): boolean {
  return credential(env, app) !== null;
}

async function sign(kid: string, der: Uint8Array<ArrayBuffer>, iat: number) {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const encode = (value: object) =>
    base64url(encoder.encode(JSON.stringify(value)));
  const header = encode({ alg: "ES256", kid });
  const claims = encode({ iss: certificates.appleTeam, iat });
  const input = `${header}.${claims}`;
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    encoder.encode(input),
  );
  return `bearer ${input}.${base64url(new Uint8Array(signature))}`;
}

// APNs allows rotation every 20–60 minutes. Share only the signing operation
// within an isolate, never a device token, request or response.
type Authorization = {
  fingerprint: string;
  issued: number;
  value: Promise<string>;
};
const authorizations = new Map<DeviceApp, Authorization>();
function authorize(app: DeviceApp, key: Credential, now: number) {
  for (const [scope, auth] of authorizations) {
    if (now < auth.issued || now - auth.issued >= 50 * 60)
      authorizations.delete(scope);
  }
  const cached = authorizations.get(app);
  if (cached?.fingerprint === key.fingerprint) return cached;
  const auth = {
    fingerprint: key.fingerprint,
    issued: now,
    value: sign(key.kid, key.der, now),
  };
  authorizations.set(app, auth);
  return auth;
}

function discard(app: DeviceApp, auth: Authorization) {
  if (authorizations.get(app) === auth) authorizations.delete(app);
}

function payload(aps: Record<string, unknown>, now: number) {
  const { event, timestamp, "content-state": state, "stale-date": stale } = aps;
  if (
    (event !== "update" && event !== "end") ||
    typeof timestamp !== "number" ||
    !Number.isSafeInteger(timestamp) ||
    timestamp <= 0 ||
    timestamp > now + 60 ||
    !state ||
    typeof state !== "object" ||
    Array.isArray(state) ||
    (event === "update" &&
      stale !== undefined &&
      (typeof stale !== "number" ||
        !Number.isSafeInteger(stale) ||
        stale <= now))
  )
    return null;
  // Build an allowlisted envelope so alerts and push-to-start fields can't escape.
  try {
    const body = JSON.stringify({
      aps: {
        event,
        timestamp,
        "content-state": state,
        ...(event === "end"
          ? { "dismissal-date": now - 1 }
          : { "stale-date": stale }),
      },
    });
    return encoder.encode(body).length <= 4096 ? body : null;
  } catch {
    return null;
  }
}

export async function sendActivity(
  env: ActivityKeys,
  app: DeviceApp,
  token: string,
  aps: Record<string, unknown>,
): Promise<Delivery> {
  if (!/^(?:[a-fA-F0-9]{2}){1,512}$/.test(token)) return "retire";
  const key = credential(env, app);
  if (!key) return "retry";
  const now = Math.floor(Date.now() / 1000);
  const body = payload(aps, now);
  if (!body) return "retire";
  const auth = authorize(app, key, now);
  const authorization = await auth.value.catch(() => null);
  if (!authorization) {
    discard(app, auth);
    return "retry";
  }
  const bundle =
    app === "player" ? "here.sharpen.stride" : "here.sharpen.rally";
  try {
    const response = await fetch(
      `https://api.push.apple.com/3/device/${token}`,
      {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
        headers: {
          authorization,
          "content-type": "application/json",
          "apns-push-type": "liveactivity",
          "apns-topic": `${bundle}.push-type.liveactivity`,
          "apns-priority": aps.event === "end" ? "10" : "5",
          "apns-expiration": "0",
        },
        body,
      },
    );
    if (response.status === 400 || response.status === 403) {
      const { reason } = await response.json<{ reason?: string }>();
      if (reason === "ExpiredProviderToken") discard(app, auth);
      if (
        reason === "BadDeviceToken" ||
        reason === "DeviceTokenNotForTopic" ||
        reason === "Forbidden"
      )
        return "retire";
    } else {
      await response.body?.cancel();
      if (response.status === 200) return "sent";
      if (response.status === 410 || response.status === 413) return "retire";
    }
  } catch {
    // Request errors can contain the private device URL. Never log them.
  }
  return "retry";
}
