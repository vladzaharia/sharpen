import type { SignedIn } from "./accounts/session";
import { signedInAccount } from "./apps";
import type { Env } from "./env";
import { validServerSignature } from "./server-link";
import { BRAND_CACHE_SECONDS, BRAND_WAIT_MS } from "./server-name";
import { type ServerBrand, serverOf } from "./web-routes";

/** One cache entry per server: the key never carries the signature. */
export const brandKey = (guild: string) =>
  new Request(`https://sharpen.invalid/server-brand/${guild}`);
/** A page never waits long for a sweater. */
function askBrand(env: Env, guild: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    env.WORKSHOPS.getByName(guild).serverBrand(true),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("slow")), BRAND_WAIT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}
/**
 * The server a sign-in link names, only when Sharpen issued the link: nothing is cached or looked up before the signature verifies.
 * It never breaks the page: any error, or a lookup slower than the bound, is the plain page.
 */
export async function signedServer(env: Env, next: string) {
  const { guild, sig } = serverOf(next);
  if (!guild || !validServerSignature(env.SESSION_SECRET, guild, sig))
    return undefined;
  try {
    const key = brandKey(guild);
    const hit = await caches.default.match(key);
    if (hit) return ((await hit.json()) as ServerBrand | null) ?? undefined;
    const brand = await askBrand(env, guild);
    // A change of kit or kickoff must not leave a public jersey in the cache.
    if (brand?.jersey) return brand;
    await caches.default
      .put(
        key,
        Response.json(brand, {
          headers: { "Cache-Control": `max-age=${BRAND_CACHE_SECONDS}` },
        }),
      )
      .catch(() => undefined);
    return brand ?? undefined;
  } catch {
    return undefined;
  }
}

/** Who is signed in. A member without a number of their own still wears the club's sweater. */
export async function ownAccount(
  request: Request,
  session: SignedIn,
  env: Env,
) {
  const account = await signedInAccount(request, session, env);
  if (!account?.guild || !account.server || account.identity) return account;
  const brand = await askBrand(env, account.guild).catch(() => null);
  return { ...account, server: { ...account.server, jersey: brand?.jersey } };
}
