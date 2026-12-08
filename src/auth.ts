import { discordRequest } from "./discord";
import type { Env } from "./env";
import { isSnowflake } from "./protocol";
import type { Actor } from "./settings";

const encoder = new TextEncoder();
export function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
function unbase64(value: string): Uint8Array {
  return Uint8Array.from(
    atob(value.replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0),
  );
}
export function randomToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}
async function hmac(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}
export async function signCookie(
  payload: object,
  secret: string,
): Promise<string> {
  const body = base64url(encoder.encode(JSON.stringify(payload)));
  return `${body}.${base64url(new Uint8Array(await crypto.subtle.sign("HMAC", await hmac(secret), encoder.encode(body))))}`;
}
export async function readCookie<T extends { expires: number }>(
  value: string | undefined,
  secret: string,
): Promise<T | null> {
  if (!value || value.length > 4096 || !secret) return null;
  try {
    const [body, signature] = value.split(".");
    if (
      !body ||
      !signature ||
      !(await crypto.subtle.verify(
        "HMAC",
        await hmac(secret),
        unbase64(signature),
        encoder.encode(body),
      ))
    )
      return null;
    const payload = JSON.parse(new TextDecoder().decode(unbase64(body))) as T;
    return typeof payload.expires === "number" && payload.expires > Date.now()
      ? payload
      : null;
  } catch {
    return null;
  }
}
export function cookie(request: Request, name: string): string | undefined {
  return request.headers
    .get("Cookie")
    ?.split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}
function cookieHeader(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
export interface LoginSession {
  id: string;
  name: string;
  csrf: string;
  expires: number;
}
export async function authenticate(
  request: Request,
  env: Env,
): Promise<{ actor: Actor; csrf: string } | null> {
  const session = await readCookie<LoginSession>(
    cookie(request, "sharpen_session"),
    env.SESSION_SECRET,
  );
  if (
    !session ||
    !isSnowflake(session.id) ||
    !isSnowflake(env.DISCORD_GUILD_ID)
  )
    return null;
  // Check current membership and permissions on every request, including after a role is revoked.
  const [member, roles, guild] = await Promise.all([
    discordRequest<{
      roles: string[];
      nick?: string;
      user: { username: string; global_name?: string; bot?: boolean };
    }>(
      "GET",
      `/guilds/${env.DISCORD_GUILD_ID}/members/${session.id}`,
      undefined,
      env.DISCORD_BOT_TOKEN,
    ),
    discordRequest<{ id: string; permissions: string }[]>(
      "GET",
      `/guilds/${env.DISCORD_GUILD_ID}/roles`,
      undefined,
      env.DISCORD_BOT_TOKEN,
    ),
    discordRequest<{ owner_id: string }>(
      "GET",
      `/guilds/${env.DISCORD_GUILD_ID}`,
      undefined,
      env.DISCORD_BOT_TOKEN,
    ),
  ]);
  if (!member || !roles || !guild || member.user.bot) return null;
  const permissions =
    guild.owner_id === session.id
      ? 8n
      : roles
          .filter(
            (role) =>
              role.id === env.DISCORD_GUILD_ID ||
              member.roles.includes(role.id),
          )
          .reduce((bits, role) => bits | BigInt(role.permissions), 0n);
  return {
    actor: {
      id: session.id,
      name: member.nick || member.user.global_name || member.user.username,
      roles: member.roles,
      permissions: permissions.toString(),
    },
    csrf: session.csrf,
  };
}
export async function authRoute(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (
    !env.SESSION_SECRET ||
    env.SESSION_SECRET.length < 32 ||
    !env.DISCORD_APPLICATION_ID
  )
    return new Response("Discord sign-in setup required", { status: 503 });
  if (url.pathname === "/auth/discord") {
    const verifier = randomToken();
    const state = randomToken();
    const challenge = base64url(
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", encoder.encode(verifier)),
      ),
    );
    const target = new URL("https://discord.com/oauth2/authorize");
    target.search = new URLSearchParams({
      client_id: env.DISCORD_APPLICATION_ID,
      response_type: "code",
      scope: "identify",
      redirect_uri: `${url.origin}/auth/callback`,
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();
    const signed = await signCookie(
      {
        verifier,
        state,
        next: safeReturnPath(url.searchParams.get("next")),
        expires: Date.now() + 10 * 60_000,
      },
      env.SESSION_SECRET,
    );
    return new Response(null, {
      status: 302,
      headers: {
        Location: target.toString(),
        "Set-Cookie": cookieHeader("sharpen_login", signed, 600),
        "Cache-Control": "no-store",
      },
    });
  }
  if (url.pathname !== "/auth/callback")
    return new Response("Not found", { status: 404 });
  const login = await readCookie<{
    verifier: string;
    state: string;
    expires: number;
    next?: string;
  }>(cookie(request, "sharpen_login"), env.SESSION_SECRET);
  if (
    !login ||
    !url.searchParams.get("code") ||
    url.searchParams.get("state") !== login.state
  )
    return new Response("Sign-in expired. Start again.", { status: 400 });
  try {
    // Discord supports public-client S256 PKCE: no client secret is needed.
    const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.DISCORD_APPLICATION_ID,
        grant_type: "authorization_code",
        code: url.searchParams.get("code") ?? "",
        code_verifier: login.verifier,
        redirect_uri: `${url.origin}/auth/callback`,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!tokenResponse.ok) {
      await tokenResponse.body?.cancel();
      throw new Error("Token exchange failed");
    }
    const token = (await tokenResponse.json()) as { access_token: string };
    const userResponse = await fetch("https://discord.com/api/v10/users/@me", {
      headers: { Authorization: `Bearer ${token.access_token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!userResponse.ok) {
      await userResponse.body?.cancel();
      throw new Error("Identity lookup failed");
    }
    const user = (await userResponse.json()) as {
      id: string;
      username: string;
    };
    if (!isSnowflake(user.id)) throw new Error("Invalid identity");
    const signed = await signCookie(
      {
        id: user.id,
        name: user.username,
        csrf: randomToken(),
        expires: Date.now() + 12 * 60 * 60_000,
      },
      env.SESSION_SECRET,
    );
    const headers = new Headers({
      Location: safeReturnPath(login.next),
      "Cache-Control": "no-store",
    });
    headers.append(
      "Set-Cookie",
      cookieHeader("sharpen_session", signed, 43200),
    );
    headers.append("Set-Cookie", cookieHeader("sharpen_login", "", 0));
    return new Response(null, { status: 302, headers });
  } catch {
    return new Response("Discord sign-in failed. Start again.", {
      status: 502,
    });
  }
}

export function safeReturnPath(value: unknown) {
  if (typeof value !== "string" || value.length > 300 || /[\r\n\\]/.test(value))
    return "/";
  return /^\/(?:profile|profiles|teams|labels|scan)(?:\?[^#]*)?$/.test(value) ||
    /^\/[sS]\/[0-9A-HJKMNP-TV-Z]{12}$/i.test(value)
    ? value
    : "/";
}

export async function validCsrf(
  request: Request,
  expected: string,
): Promise<boolean> {
  const token = request.headers.get("X-CSRF-Token");
  if (!token || token.length !== expected.length) return false;
  const key = await hmac(expected);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(expected),
  );
  return crypto.subtle.verify("HMAC", key, signature, encoder.encode(token));
}
