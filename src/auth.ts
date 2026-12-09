import { DiscordError, discordRequest } from "./discord";
import type { Env } from "./env";
import { avatarHash, isSnowflake } from "./protocol";
import type { Actor } from "./settings";
import { isAdmin } from "./settings";
import { accessError, dashboardPage } from "./web-routes";

const encoder = new TextEncoder();
export function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
function unbase64(value: string): Uint8Array<ArrayBuffer> {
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
  audience?: "activity";
}
export async function loginSession(request: Request, env: Env) {
  const bearer = request.headers
    .get("Authorization")
    ?.match(/^Bearer (\S+)$/)?.[1];
  const session = await readCookie<LoginSession>(
    bearer || cookie(request, "sharpen_session"),
    env.SESSION_SECRET,
  );
  return session &&
    isSnowflake(session.id) &&
    (bearer ? session.audience === "activity" : !session.audience)
    ? session
    : null;
}
export function validOrigin(request: Request, env: Env): boolean {
  const origin = request.headers.get("Origin");
  // Exact tuple origins: no suffix matching, arbitrary Discord apps, or opaque origins.
  return (
    origin === new URL(request.url).origin ||
    origin === `https://${env.DISCORD_APPLICATION_ID}.discordsays.com`
  );
}
export async function activityLogin(
  payload: unknown,
  env: Env,
): Promise<Response> {
  const input = payload as { code?: unknown; verifier?: unknown } | null;
  if (
    !input ||
    typeof input.code !== "string" ||
    input.code.length > 2048 ||
    !input.code ||
    typeof input.verifier !== "string" ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(input.verifier)
  )
    return Response.json(
      { error: "Invalid Discord authorization." },
      { status: 400 },
    );
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32)
    return Response.json(
      { error: "Discord sign-in setup required." },
      { status: 503 },
    );
  try {
    const response = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.DISCORD_APPLICATION_ID,
        grant_type: "authorization_code",
        code: input.code,
        code_verifier: input.verifier,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Token exchange failed");
    }
    const token = (await response.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!token.access_token) throw new Error("Missing access token");
    const identity = await fetch("https://discord.com/api/v10/users/@me", {
      headers: { Authorization: `Bearer ${token.access_token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!identity.ok) {
      await identity.body?.cancel();
      throw new Error("Identity lookup failed");
    }
    const user = (await identity.json()) as { id: string; username: string };
    if (!isSnowflake(user.id)) throw new Error("Invalid identity");
    const csrf = randomToken();
    const expires =
      Date.now() +
      Math.min(3600, Math.max(60, token.expires_in || 3600)) * 1000;
    const session = await signCookie(
      { id: user.id, name: user.username, csrf, expires, audience: "activity" },
      env.SESSION_SECRET,
    );
    return Response.json({
      session,
      csrf,
      expires,
      access_token: token.access_token,
    });
  } catch {
    return Response.json(
      { error: "Discord sign-in failed. Reopen the Activity." },
      { status: 502 },
    );
  }
}
// Membership is checked first so guilds the user is not in cost one request.
function guildDetails(guildId: string, env: Env) {
  return Promise.all([
    discordRequest<{ id: string; permissions: string }[]>(
      "GET",
      `/guilds/${guildId}/roles`,
      undefined,
      env.DISCORD_BOT_TOKEN,
    ),
    discordRequest<{ owner_id: string; name?: string; icon?: string | null }>(
      "GET",
      `/guilds/${guildId}`,
      undefined,
      env.DISCORD_BOT_TOKEN,
    ),
  ]);
}
export async function guildActor(
  session: Pick<LoginSession, "id">,
  guildId: string,
  env: Env,
): Promise<
  (Actor & { server: { id: string; name: string; icon: string | null } }) | null
> {
  if (!isSnowflake(guildId)) return null;
  try {
    const member = await discordRequest<{
      roles: string[];
      nick?: string;
      user: {
        username: string;
        global_name?: string;
        bot?: boolean;
        avatar?: string | null;
      };
    }>(
      "GET",
      `/guilds/${guildId}/members/${session.id}`,
      undefined,
      env.DISCORD_BOT_TOKEN,
    );
    if (!member || member.user.bot) return null;
    const [roles, guild] = await guildDetails(guildId, env);
    if (!roles || !guild) return null;
    const permissions =
      guild.owner_id === session.id
        ? 8n
        : roles
            .filter(
              (role) => role.id === guildId || member.roles.includes(role.id),
            )
            .reduce((bits, role) => bits | BigInt(role.permissions), 0n);
    return {
      id: session.id,
      name: member.nick || member.user.global_name || member.user.username,
      avatar: avatarHash(member.user.avatar),
      server: {
        id: guildId,
        name: guild.name || "",
        icon: avatarHash(guild.icon)
          ? `/guild-icons/${guildId}/${guild.icon}.png`
          : null,
      },
      roles: member.roles,
      permissions: permissions.toString(),
    };
  } catch (error) {
    if (
      error instanceof DiscordError &&
      (error.status === 403 || error.status === 404)
    )
      return null;
    throw error;
  }
}
export async function managedServers(
  session: Pick<LoginSession, "id">,
  env: Env,
  includeMembers = false,
) {
  const installed: { id: string; name: string; icon?: string | null }[] = [];
  let after = "";
  while (true) {
    const page =
      (await discordRequest<
        { id: string; name: string; icon?: string | null }[]
      >(
        "GET",
        `/users/@me/guilds?limit=200${after ? `&after=${after}` : ""}`,
        undefined,
        env.DISCORD_BOT_TOKEN,
      )) ?? [];
    installed.push(...page);
    if (page.length < 200) break;
    const next = page.at(-1)?.id ?? "";
    if (!next || next === after) break;
    after = next;
  }
  const result: {
    id: string;
    name: string;
    icon: string | null;
    manager: boolean;
  }[] = [];
  for (let offset = 0; offset < installed.length; offset += 4) {
    const checked = await Promise.all(
      installed.slice(offset, offset + 4).map(async (guild) => {
        const actor = await guildActor(session, guild.id, env);
        return actor &&
          (includeMembers ||
            (await env.WORKSHOPS.getByName(guild.id).authorized(actor)))
          ? { ...guild, manager: isAdmin(actor) }
          : null;
      }),
    );
    for (const guild of checked)
      if (guild)
        result.push({
          id: guild.id,
          name: guild.name,
          icon:
            guild.icon && /^(a_)?[a-f\d]{32}$/.test(guild.icon)
              ? `/guild-icons/${guild.id}/${guild.icon}.png`
              : null,
          manager: guild.manager,
        });
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}
export async function authenticate(
  request: Request,
  env: Env,
): Promise<{ actor: Actor; csrf: string; guildId: string } | null> {
  const session = await loginSession(request, env);
  const guildId =
    request.headers.get("X-Sharpen-Guild") || env.DISCORD_GUILD_ID;
  if (!session || !isSnowflake(guildId)) return null;
  // Check current membership and permissions on every request, including after a role is revoked.
  const actor = await guildActor(session, guildId, env);
  return actor ? { actor, csrf: session.csrf, guildId } : null;
}
export async function authRoute(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (
    !env.SESSION_SECRET ||
    env.SESSION_SECRET.length < 32 ||
    !env.DISCORD_APPLICATION_ID
  )
    return accessError(
      "setup",
      503,
      safeReturnPath(url.searchParams.get("next")),
    );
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
      prompt: url.searchParams.get("interactive") === "1" ? "consent" : "none",
    }).toString();
    const signed = await signCookie(
      {
        verifier,
        state,
        silent: url.searchParams.get("interactive") !== "1",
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
    next?: string;
    state: string;
    silent?: boolean;
    expires: number;
  }>(cookie(request, "sharpen_login"), env.SESSION_SECRET);
  if (!login || url.searchParams.get("state") !== login.state)
    return accessError("expired", 400);
  if (
    login.silent &&
    ["consent_required", "login_required", "interaction_required"].includes(
      url.searchParams.get("error") ?? "",
    )
  ) {
    const target = new URL("/auth/discord", url.origin);
    target.searchParams.set("interactive", "1");
    target.searchParams.set("next", safeReturnPath(login.next));
    return Response.redirect(target.toString(), 302);
  }
  if (!url.searchParams.get("code"))
    return accessError("cancelled", 400, safeReturnPath(login.next));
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
    return accessError("discord", 502, safeReturnPath(login.next));
  }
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

export function safeReturnPath(value: unknown) {
  if (typeof value !== "string" || value.length > 300 || /[\r\n\\]/.test(value))
    return "/";
  const path = /^[^?#]+/.exec(value)?.[0];
  return path && !value.includes("#") && dashboardPage(path) ? value : "/";
}
