import {
  forgetServers,
  guildActor,
  loginSession,
  validCsrf,
  validOrigin,
} from "./auth";
import type { Env } from "./env";
import { isSnowflake } from "./protocol";

const jsonError = (error: string, status = 400, field?: string) =>
  Response.json({ error, ...(field ? { field } : {}) }, { status });

const BODY_LIMIT = 400000;

/** `POST /api/player/action`: every write the Player app makes, for the signed-in member only. */
export async function playerActionRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/api/player/action") return null;
  if (request.method !== "POST") return jsonError("Method not allowed.", 405);
  const guildId =
    url.searchParams.get("guild") || request.headers.get("X-Sharpen-Guild");
  if (!isSnowflake(guildId)) return jsonError("Choose a Discord server.");
  let auth: {
    actor: NonNullable<Awaited<ReturnType<typeof guildActor>>>;
    csrf: string;
  };
  try {
    const session = await loginSession(request, env);
    if (!session) return jsonError("Sign in with Discord.", 401);
    const actor = await guildActor(session, guildId, env);
    if (!actor) {
      await forgetServers(session, env);
      return jsonError("Discord server access required.", 403);
    }
    auth = { actor, csrf: session.csrf };
  } catch {
    return jsonError("Unable to verify Discord membership.", 503);
  }
  if (
    !validOrigin(request, env) ||
    !(await validCsrf(request, auth.csrf)) ||
    !request.headers.get("Content-Type")?.startsWith("application/json")
  )
    return jsonError("This page is out of date.", 403);
  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > BODY_LIMIT) return jsonError("That is too large.");
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("not an object");
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonError("Couldn’t read that. Try again.");
  }
  const workshop = env.WORKSHOPS.getByName(guildId);
  await workshop.bootstrap(guildId);
  const outcome = await workshop.playerAction(auth.actor, body);
  if ("error" in outcome) return jsonError(outcome.error, 400, outcome.field);
  return Response.json(outcome.result);
}
