import {
  accessUnavailable,
  authenticate,
  serverMember,
  validJsonWrite,
} from "../auth";
import {
  ACCESS_ERRORS,
  ACCOUNT_ADMIN_ONLY,
  ACCOUNT_NOT_IN_SERVER,
} from "../copy";
import type { Env } from "../env";
import { isSnowflake } from "../protocol";
import { jsonObject } from "../request-body";
import { isAdmin } from "../settings";
import { personAccount, publicAccount } from "./directory";
import { signOutEverywhere } from "./events";

const READ = "/api/people/account";
const SIGN_OUT = "/api/people/account/sign-out";
const BODY_LIMIT = 4096;

const refuse = (error: string, status: number) =>
  Response.json({ error }, { status });

/** The target and request id of a write body, or null for any other shape. */
async function writeBody(request: Request) {
  try {
    const body = await jsonObject(request, BODY_LIMIT);
    const keys = Object.keys(body);
    if (
      typeof body.id !== "string" ||
      keys.some((key) => key !== "id" && key !== "requestId") ||
      (body.requestId !== undefined &&
        (typeof body.requestId !== "string" || body.requestId.length > 64))
    )
      return null;
    return body.id;
  } catch {
    return null;
  }
}

/** A server administrator reads a member's account and signs them out everywhere. Never adds or removes a sign-in method. */
export async function peopleAccountRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== READ && !url.pathname.startsWith(`${READ}/`))
    return null;
  const write = url.pathname === SIGN_OUT && request.method === "POST";
  if (!write && !(url.pathname === READ && request.method === "GET"))
    return refuse("Not found.", 404);
  if (request.headers.has("Authorization"))
    return refuse("Sign in with Discord.", 401);
  const auth = await authenticate(request, env, url);
  if (auth instanceof Response) return auth;
  if (auth.session.audience) return refuse("Sign in with Discord.", 401);
  if (!isAdmin(auth.actor)) return refuse(ACCOUNT_ADMIN_ONLY, 403);
  let id: string | null;
  if (write) {
    if (!(await validJsonWrite(request, env, auth.csrf)))
      return refuse(ACCESS_ERRORS.stale, 403);
    id = await writeBody(request);
    if (id === null) return refuse(ACCESS_ERRORS.stale, 403);
  } else id = url.searchParams.get("id");
  if (!isSnowflake(id)) return refuse("Choose a person.", 400);
  try {
    if (!(await serverMember(auth.guildId, id, env)))
      return refuse(ACCOUNT_NOT_IN_SERVER, 404);
    const account = await personAccount(env, id);
    if (!write)
      return Response.json({
        csrf: auth.csrf,
        account: account && publicAccount(account),
      });
    if (!account) return refuse(ACCOUNT_NOT_IN_SERVER, 404);
    await signOutEverywhere(
      env,
      { accountId: account.accountId },
      { accountId: auth.session.accountId, guildId: auth.guildId },
    );
    return Response.json({ signedOut: true });
  } catch {
    return accessUnavailable("membership");
  }
}
