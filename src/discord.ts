import { COMPONENTS_V2 } from "./discord-layout";
import type { Message } from "./protocol";

export class DiscordError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number,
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

export async function discordRequest<T>(
  method: string,
  path: string,
  payload?: unknown,
  botToken?: string,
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
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`https://discord.com/api/v10${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(botToken ? { Authorization: `Bot ${botToken}` } : {}),
      },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      signal: controller.signal,
    });
    if (!response.ok) {
      let retryAfterMs = 0;
      if (response.status === 429) {
        const body = (await response.json()) as { retry_after?: number };
        retryAfterMs = Math.ceil((body.retry_after ?? 1) * 1000);
      } else {
        await response.body?.cancel();
      }
      throw new DiscordError(response.status, retryAfterMs);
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
