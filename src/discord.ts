import { COMPONENTS_V2 } from "./discord-layout";
import { CANONICAL_ORIGIN } from "./origin";
import type { Message } from "./protocol";

export class DiscordError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number,
    readonly global = false,
  ) {
    super(`Discord request failed (${status})`);
  }
}

export async function editDiscordMessage(
  path: string,
  payload: Message,
  botToken?: string,
): Promise<string | null> {
  const result = await discordRequest<{ id?: string }>(
    "PATCH",
    path,
    payload,
    botToken,
  );
  return result?.id ?? null;
}

/** What Discord says about the route's bucket on a successful call. */
export type RateInfo = { remaining: number; resetAfterMs: number };

/** The bucket headers of a response; null when Discord sent none. */
export function rateInfo(headers: Headers): RateInfo | null {
  const remaining = headers.get("X-RateLimit-Remaining");
  const reset = headers.get("X-RateLimit-Reset-After");
  if (remaining === null || reset === null) return null;
  const left = Number(remaining);
  const seconds = Number(reset);
  if (!Number.isFinite(left) || !Number.isFinite(seconds) || seconds < 0)
    return null;
  return { remaining: left, resetAfterMs: Math.ceil(seconds * 1000) };
}

/** `onRate` hears the bucket headers of a successful response; no caller needs it but the send loop. */
export async function discordRequest<T>(
  method: string,
  path: string,
  payload?: unknown,
  botToken?: string,
  timeoutMs = 5000,
  onRate?: (info: RateInfo) => void,
): Promise<T | null> {
  if (
    method === "PATCH" &&
    payload &&
    typeof payload === "object" &&
    "flags" in payload &&
    typeof payload.flags === "number" &&
    payload.flags & COMPONENTS_V2
  )
    payload = { ...payload, content: null, embeds: [], poll: null };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`https://discord.com/api/v10${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        "User-Agent": `DiscordBot (${CANONICAL_ORIGIN}, 1.0)`,
        ...(botToken ? { Authorization: `Bot ${botToken}` } : {}),
      },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      signal: controller.signal,
    });
    if (!response.ok) {
      let retryAfterMs = 0;
      let global = false;
      if (response.status === 429) {
        let seconds = Number.NaN;
        try {
          const body = (await response.json()) as {
            retry_after?: number;
            global?: boolean;
          };
          seconds = Number(body.retry_after);
          global = body.global === true;
        } catch {
          // A non-JSON body is a Cloudflare ban page, which blocks every route.
          global = true;
        }
        const header =
          response.headers.get("Retry-After") ??
          response.headers.get("X-RateLimit-Reset-After");
        // A missing header is no delay information, not a zero-second delay.
        if (!Number.isFinite(seconds) && header) seconds = Number(header);
        if (response.headers.get("X-RateLimit-Global")) global = true;
        retryAfterMs = Math.ceil(
          (Number.isFinite(seconds) && seconds >= 0 ? seconds : 1) * 1000,
        );
      } else {
        await response.body?.cancel();
      }
      throw new DiscordError(response.status, retryAfterMs, global);
    }
    const rate = onRate ? rateInfo(response.headers) : null;
    try {
      if (rate) onRate?.(rate);
    } catch {
      // A listener's failure is not the request's: Discord has accepted it.
    }
    if (response.status === 204) return null;
    return (await response.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
}

export async function verifyDiscordRequest(
  request: Request,
  body: string,
  publicKey: string,
  now = Date.now(),
): Promise<boolean> {
  const signature = request.headers.get("X-Signature-Ed25519");
  const timestamp = request.headers.get("X-Signature-Timestamp");
  if (
    !signature ||
    !/^[a-f\d]{128}$/i.test(signature) ||
    !timestamp ||
    !/^\d{10,12}$/.test(timestamp) ||
    !/^[a-f\d]{64}$/i.test(publicKey)
  )
    return false;
  if (Math.abs(now - Number(timestamp) * 1000) > 5 * 60 * 1000) return false;
  try {
    const bytes = (hex: string) =>
      Uint8Array.from(hex.match(/../g) ?? [], (byte) =>
        Number.parseInt(byte, 16),
      );
    const key = await crypto.subtle.importKey(
      "raw",
      bytes(publicKey),
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      "Ed25519",
      key,
      bytes(signature),
      new TextEncoder().encode(timestamp + body),
    );
  } catch {
    return false;
  }
}
