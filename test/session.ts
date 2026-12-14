import { env } from "cloudflare:test";
import { SESSION_COOKIE, randomToken, signCookie } from "../src/auth";
import { hex } from "../src/bytes";
import { REVIEW_PREFIX, reviewKey } from "../src/review/access";

export interface TestSession {
  /** Value for a Cookie header; "" for an Activity session. */
  cookie: string;
  /** "Bearer …" for an Activity session only. */
  authorization?: string;
  csrf: string;
  key: string;
  accountId: string;
}

/** Signs a person in the way the product does today and returns what a request needs. */
export async function signedIn(
  person: { id: string; name?: string; avatar?: string },
  options: { audience?: "activity" | "review"; origin?: string } = {},
): Promise<TestSession> {
  const csrf = randomToken();
  const { audience } = options;
  const signed = await signCookie(
    {
      id: person.id,
      name: person.name ?? "Skater",
      ...(person.avatar ? { avatar: person.avatar } : {}),
      csrf,
      expires: Date.now() + 600_000,
      ...(audience ? { audience } : {}),
    },
    audience === "review" ? reviewKey(env) : env.SESSION_SECRET,
  );
  const token = audience === "review" ? REVIEW_PREFIX + signed : signed;
  const key = hex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
    ),
  );
  return {
    cookie: audience === "activity" ? "" : `${SESSION_COOKIE}=${token}`,
    ...(audience === "activity" ? { authorization: `Bearer ${token}` } : {}),
    csrf,
    key,
    accountId: person.id,
  };
}
