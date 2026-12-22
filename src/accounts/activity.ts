import { tooManyRequests } from "../auth";
import type { Env } from "../env";
import { isSnowflake } from "../protocol";
import { networkOf } from "./email";
import { accountsContext } from "./index";
import { PLACEHOLDER_EMAIL_DOMAIN } from "./lifetimes";
import { countOne } from "./rate";
import { issueSession } from "./session";

const FAILED_WINDOW_MS = 10 * 60_000;
/** Failed sign-ins from one address in ten minutes. Only failures count, so a team that opens the Activity together never meets it; the room above one team is for an address many people share. */
const FAILED_MAX = 100;

async function failedTooOften(env: Env, key: string) {
  const row = await env.ACCOUNTS.prepare(
    'SELECT "count" FROM "rateLimit" WHERE "key" = ? AND "lastRequest" >= ?',
  )
    .bind(key, Date.now() - FAILED_WINDOW_MS)
    .first<{ count: number }>();
  return (row?.count ?? 0) >= FAILED_MAX;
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
  const attempts = `activity\0${networkOf(ip)}`;
  if (await failedTooOften(env, attempts))
    return tooManyRequests(FAILED_WINDOW_MS / 1000);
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
    await countOne(env, attempts, FAILED_WINDOW_MS);
    return Response.json(
      { error: "Discord sign-in failed. Reopen the Activity." },
      { status: 502 },
    );
  }
}
