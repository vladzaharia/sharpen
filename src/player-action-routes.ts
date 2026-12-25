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
  const blocks = url.pathname === "/api/people/blocks";
  const message = url.pathname === "/api/player/message";
  if (!blocks && !dismiss && !message && url.pathname !== "/api/player/action")
    return null;
  if (request.method !== "POST" && !(blocks && request.method === "GET"))
    return jsonError("Method not allowed.", 405);
  const auth = await authenticate(request, env, url, false, () =>
    jsonError("This page is out of date.", 403),
  );
  if (auth instanceof Response) return auth;
  const { guildId } = auth;
  if (blocks && request.method === "GET") {
    const workshop = sessionWorkshop(env, auth.session, guildId);
    await workshop.bootstrap(guildId);
    const outcome = await workshop.peopleBlocks(auth.actor);
    if ("error" in outcome) return jsonError(outcome.error);
    return Response.json(outcome.result, {
      headers: { "Cache-Control": "no-store" },
    });
  }
  if (!(await validJsonWrite(request, env, auth.csrf)))
    return jsonError("This page is out of date.", 403);
  let body: Record<string, unknown>;
  try {
    body = await jsonObject(
      request,
      dismiss || blocks || message ? 2048 : BODY_LIMIT,
    );
  } catch (error) {
    return jsonError(
      error instanceof InputError
        ? error.message
        : "Couldn’t read that. Try again.",
    );
  }
  const workshop = sessionWorkshop(env, auth.session, guildId);
  await workshop.bootstrap(guildId);
  // Answered for one person on a press, never part of a page read or a stored copy.
  if (message)
    return Response.json(
      await workshop.messageTeammate(auth.actor, { person: body.person }),
      { headers: { "Cache-Control": "no-store" } },
    );
  if (blocks) {
    const outcome = await workshop.peopleBlocks(auth.actor, body);
    return "error" in outcome
      ? jsonError(outcome.error)
      : Response.json(outcome.result, {
          headers: { "Cache-Control": "no-store" },
        });
  }
  const outcome = dismiss
    ? await workshop.dismissAnnouncement(auth.actor, body)
    : await workshop.playerAction(auth.actor, body);
  if ("error" in outcome) return jsonError(outcome.error, 400, outcome.field);
  return Response.json(outcome.result);
}
