import { env } from "cloudflare:test";
import { accountsContext } from "../src/accounts";
import { PLACEHOLDER_EMAIL_DOMAIN } from "../src/accounts/lifetimes";
import { issueSession } from "../src/accounts/session";
import type { Env } from "../src/env";

export interface TestSession {
  /** Value for a Cookie header; "" for an Activity session. */
  cookie: string;
  /** "Bearer …" for an Activity session only. */
  authorization?: string;
  csrf: string;
  key: string;
  accountId: string;
}

/** Signs a person in the way the product does and returns what a request needs. A demo session is for a person named REVIEW_USER. */
export async function signedIn(
  person: { id: string; name?: string; avatar?: string },
  options: { audience?: "activity" | "review"; origin?: string } = {},
): Promise<TestSession> {
  const { audience } = options;
  const origin = options.origin ?? "https://sharpen.example";
  const { internalAdapter } = await accountsContext(env as Env, origin);
  const demo = audience === "review";
  const email = demo
    ? `${person.id}@sharpen.example`
    : `${person.id}@${PLACEHOLDER_EMAIL_DOMAIN}`;
  const user =
    (await internalAdapter.findUserByEmail(email))?.user ??
    (await internalAdapter.createUser(
      {
        name: person.name ?? "Skater",
        email,
        emailVerified: false,
        ...(person.avatar
          ? {
              image: `https://cdn.discordapp.com/avatars/${person.id}/${person.avatar}.png`,
            }
          : {}),
        ...(demo
          ? { username: email, kind: "demo" }
          : { discordId: person.id, kind: "person" }),
      },
      demo
        ? { method: "admin" }
        : { method: "oauth", oauth: { providerId: "discord" } },
    ));
  const issued = await issueSession(env as Env, origin, user.id, audience);
  // The token alone: a stale cache cookie would keep a signed-out session readable for 30 seconds.
  const cookie = `__Secure-sharpen.session_token=${issued.signed}`;
  return {
    cookie: audience === "activity" ? "" : cookie,
    ...(audience === "activity"
      ? { authorization: `Bearer ${issued.signed}` }
      : {}),
    csrf: issued.session.csrf,
    key: issued.session.key,
    accountId: user.id,
  };
}
