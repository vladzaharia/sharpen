import { authenticate, validJsonWrite } from "./auth";
import type { Env } from "./env";
import { InputError } from "./errors";
import { jsonObject } from "./request-body";
import { sessionWorkshop } from "./review/access";

const jsonError = (error: string, status = 400, field?: string) =>
  Response.json({ error, ...(field ? { field } : {}) }, { status });

const BODY_LIMIT = 400000;

/** Player writes and the announcement dismissal shared with Rally. The session owns every write. */
export async function playerActionRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  const dismiss = url.pathname === "/api/announcements/dismiss";
  if (!dismiss && url.pathname !== "/api/player/action") return null;
  if (request.method !== "POST") return jsonError("Method not allowed.", 405);
  const auth = await authenticate(request, env, url);
  if (auth instanceof Response) return auth;
  const { guildId } = auth;
  if (!(await validJsonWrite(request, env, auth.csrf)))
    return jsonError("This page is out of date.", 403);
  let body: Record<string, unknown>;
  try {
    body = await jsonObject(request, dismiss ? 2048 : BODY_LIMIT);
  } catch (error) {
    return jsonError(
      error instanceof InputError
        ? error.message
        : "Couldn’t read that. Try again.",
    );
  }
  const workshop = sessionWorkshop(env, auth.session, guildId);
  await workshop.bootstrap(guildId);
  const outcome = dismiss
    ? await workshop.dismissAnnouncement(auth.actor, body)
    : await workshop.playerAction(auth.actor, body);
  if ("error" in outcome) return jsonError(outcome.error, 400, outcome.field);
  return Response.json(outcome.result);
}
