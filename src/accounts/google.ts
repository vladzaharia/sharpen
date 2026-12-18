import { verifyGoogleIdToken } from "better-auth/social-providers";
import type { Env } from "../env.ts";
import { OAUTH_PLACEHOLDER_SUFFIX } from "./lifetimes.ts";
import type { Providers } from "./methods.ts";

/** An address no person can hold, one per Google identity. The library needs one; nothing reads it, mails it or matches it to a person. */
async function placeholderFor(subject: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(subject),
  );
  const hex = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `google-${hex.slice(0, 32)}@oauth${OAUTH_PLACEHOLDER_SUFFIX}`;
}

/**
 * The library's `socialProviders` entry for Google. Only the subject is used: the scope is `openid`, so no email or name is asked for or kept.
 *
 * In the code flow the library does not check the id token: it only decodes it. Here the token's signature (Google's published keys), issuer, audience, expiry and age are all checked before the identity is trusted. The token is read only from the token endpoint's answer, never from the callback request. State and PKCE are the library's.
 */
export function googleProvider(env: Env): Providers {
  const audience = env.GOOGLE_CLIENT_ID;
  return {
    google: {
      clientId: audience,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      disableSignUp: true,
      disableDefaultScope: true,
      includeGrantedScopes: false,
      scope: ["openid"],
      prompt: "select_account",
      getUserInfo: async (token) => {
        if (!token.idToken) return null;
        const claims = await verifyGoogleIdToken({
          token: token.idToken,
          audience,
        });
        if (!claims || typeof claims.sub !== "string" || !claims.sub)
          return null;
        return {
          user: {
            name: "",
            email: await placeholderFor(claims.sub),
            emailVerified: false,
          },
          data: claims as never,
        };
      },
    },
  };
}
