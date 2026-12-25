import { authenticate, validJsonWrite } from "./auth";
import type { Env } from "./env";
import { InputError } from "./errors";
import { jsonObject } from "./request-body";
import { sessionWorkshop } from "./review/access";

const PLAYER = "/api/player/join";
const BENCH = "/api/gameday/bench/joins";
const MANAGER = "/api/people/join-requests";

/** One status and one shape for every refusal. */
const refusal = (error = "This page is out of date.") =>
  Response.json(
    { error },
    { status: 403, headers: { "Cache-Control": "no-store" } },
  );

/** Ask to join a team: the asker's side, the Captains' side and the managers' side. */
export async function joinRequestRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path !== PLAYER && path !== BENCH && path !== MANAGER) return null;
  if (request.method !== "GET" && request.method !== "POST")
    return Response.json({ error: "Method not allowed." }, { status: 405 });
  const auth = await authenticate(request, env, url, false, () => refusal());
  if (auth instanceof Response) return auth;
  const workshop = sessionWorkshop(env, auth.session, auth.guildId);
  await workshop.bootstrap(auth.guildId);
  const team = url.searchParams.get("team");
  let outcome: { result: object | undefined } | { error: string };
  if (request.method === "GET") {
    // The Captains' read names a team; the managers' read is every team.
    if (path === BENCH && !team) return refusal();
    outcome =
      path === PLAYER
        ? await workshop.joinView(auth.actor)
        : await workshop.joinRequests(auth.actor, path === BENCH ? team : null);
  } else {
    if (!(await validJsonWrite(request, env, auth.csrf))) return refusal();
    let body: Record<string, unknown>;
    try {
      body = await jsonObject(request, 2048);
    } catch (error) {
      return refusal(error instanceof InputError ? error.message : undefined);
    }
    // Only the managers' side names a roster entry.
    if (path === BENCH) delete body.roster;
    outcome =
      path === PLAYER
        ? await workshop.joinAction(auth.actor, body)
        : await workshop.joinAnswer(auth.actor, body);
  }
  if ("error" in outcome) return refusal(outcome.error);
  return Response.json(
    { ...outcome.result, csrf: auth.csrf, guildId: auth.guildId },
    { headers: { "Cache-Control": "no-store" } },
  );
}
