import { tooManyRequests } from "../auth";
import type { Env } from "../env";
import { isSnowflake } from "../protocol";
import { networkOf } from "./email";
import { accountsContext } from "./index";
import { PLACEHOLDER_EMAIL_DOMAIN } from "./lifetimes";
import { issueSession } from "./session";

const FAILED_WINDOW_MS = 10 * 60_000;
/** Codes Discord refused from one address in ten minutes. Only those count, so a team that opens the Activity together never meets it; the room above one team is for an address many people share. */
const FAILED_MAX = 100;
/** The address Cloudflare gives a request sent by another zone's Worker, as Discord's Activity proxy does: everyone arrives from it, so it is never refused. */
const SHARED_PROXY = networkOf("2a06:98c0:3600::103");
/** Discord's limit is on this application, so one row holds every address until its Retry-After has passed, at most ten minutes. */
const DISCORD_WAIT = "activity\0discord";
const DISCORD_WAIT_MAX_S = 600;

/** Seconds left of the wait Discord asked for; 0 when there is none. */
async function discordWait(env: Env) {
  const row = await env.ACCOUNTS.prepare(
    'SELECT "lastRequest" AS "until" FROM "rateLimit" WHERE "key" = ?',
  )
    .bind(DISCORD_WAIT)
    .first<{ until: number }>();
  return Math.max(0, Math.ceil(((row?.until ?? 0) - Date.now()) / 1000));
}

/** Keeps the later of two waits. The row's time is the wait's end, so the cleanup drops it afterwards. */
async function holdForDiscord(env: Env, seconds: number) {
  await env.ACCOUNTS.prepare(
    `INSERT INTO "rateLimit" ("id","key","count","lastRequest") VALUES (?1, ?2, 1, ?3)
     ON CONFLICT ("key") DO UPDATE SET "lastRequest" = MAX("lastRequest", ?3)`,
  )
    .bind(crypto.randomUUID(), DISCORD_WAIT, Date.now() + seconds * 1000)
    .run();
}

async function failedTooOften(env: Env, key: string) {
  const row = await env.ACCOUNTS.prepare(
    'SELECT "count" FROM "rateLimit" WHERE "key" = ? AND "lastRequest" > ?',
  )
    .bind(key, Date.now() - FAILED_WINDOW_MS)
    .first<{ count: number }>();
  return (row?.count ?? 0) >= FAILED_MAX;
}

/** Counts a refused code in a ten-minute window that starts with the first one; later ones do not extend it. */
async function countRefused(env: Env, key: string) {
  await env.ACCOUNTS.prepare(
    `INSERT INTO "rateLimit" ("id","key","count","lastRequest") VALUES (?1, ?2, 1, ?3)
     ON CONFLICT ("key") DO UPDATE SET
       "count" = CASE WHEN ?3 - "lastRequest" >= ?4 THEN 1 ELSE "count" + 1 END,
       "lastRequest" = CASE WHEN ?3 - "lastRequest" >= ?4 THEN ?3 ELSE "lastRequest" END`,
  )
    .bind(crypto.randomUUID(), key, Date.now(), FAILED_WINDOW_MS)
    .run();
}

/** Signs a person into the Discord Activity. Discord's public client has no secret, and no email is requested. */
export async function activitySignIn(
  payload: unknown,
  env: Env,
  origin: string,
  ip: string,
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
  const network = networkOf(ip);
  const attempts = network === SHARED_PROXY ? null : `activity\0${network}`;
  if (attempts && (await failedTooOften(env, attempts)))
    return tooManyRequests(FAILED_WINDOW_MS / 1000);
  const wait = await discordWait(env);
  if (wait) return tooManyRequests(wait);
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
      // Only a refused code is a bad attempt: not an outage, a timeout or Discord's own limit.
      if (attempts && response.status === 400)
        await countRefused(env, attempts);
      const asked = Math.ceil(Number(response.headers.get("Retry-After")));
      if (response.status === 429 && asked > 0) {
        const seconds = Math.min(asked, DISCORD_WAIT_MAX_S);
        await holdForDiscord(env, seconds);
        return tooManyRequests(seconds);
      }
      throw new Error("Token exchange failed");
    }
    const token = (await response.json()) as { access_token?: string };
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
    const { adapter, internalAdapter } = await accountsContext(env, origin);
    const find = () =>
      adapter.findOne<{ id: string }>({
        model: "user",
        where: [{ field: "discordId", value: user.id }],
      });
    // A first contact creates the account; a concurrent one loses to the unique Discord ID and finds it.
    const account =
      (await find()) ??
      (await internalAdapter
        .createOAuthUser(
          {
            name: user.username,
            email: `${user.id}@${PLACEHOLDER_EMAIL_DOMAIN}`,
            emailVerified: false,
            discordId: user.id,
            kind: "person",
          } as Parameters<typeof internalAdapter.createOAuthUser>[0],
          { providerId: "discord", accountId: user.id },
        )
        .then((created) => created.user)
        .catch(async (error) => {
          const existing = await find();
          if (!existing) throw error;
          return existing;
        }));
    // A first contact the web sign-in never finished has a person and no account row; the same repair as there.
    const linked = await internalAdapter.findAccounts(account.id);
    if (
      !linked.some((a) => a.providerId === "discord" && a.accountId === user.id)
    )
      await internalAdapter
        .linkAccount({
          userId: account.id,
          providerId: "discord",
          accountId: user.id,
        })
        .catch(async (error) => {
          const again = await internalAdapter.findAccounts(account.id);
          if (!again.some((a) => a.providerId === "discord")) throw error;
        });
    const issued = await issueSession(
      env,
      origin,
      account.id,
      "activity",
      "discord",
    );
    return Response.json({
      session: issued.signed,
      csrf: issued.session.csrf,
      expires: issued.session.expires,
      access_token: token.access_token,
    });
  } catch {
    return Response.json(
      { error: "Discord sign-in failed. Reopen the Activity." },
      { status: 502 },
    );
  }
}
