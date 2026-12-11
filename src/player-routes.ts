import { forgetServers, guildActor, loginSession } from "./auth";
import type { Env } from "./env";
import type { PlayerView } from "./player/views";
import { isSnowflake } from "./protocol";

const jsonError = (error: string, status = 400) =>
  Response.json({ error }, { status });

/** Which read a path asks for, and the id in it. */
function readOf(path: string): { view: PlayerView; id?: string } | null {
  if (path === "/api/player") return { view: "home" };
  if (path === "/api/player/games") return { view: "games" };
  if (path === "/api/player/me") return { view: "me" };
  if (path === "/api/player/schedule") return { view: "schedule" };
  if (path === "/api/player/sharpening") return { view: "sharpening" };
  if (path === "/api/player/rules") return { view: "rules" };
  const game = /^\/api\/player\/games\/([^/]+)$/.exec(path);
  if (game) return { view: "game", id: decodeURIComponent(game[1] ?? "") };
  const person = /^\/api\/player\/players\/([^/]+)$/.exec(path);
  if (person)
    return { view: "person", id: decodeURIComponent(person[1] ?? "") };
  return null;
}

/**
 * The Player app's reads. The server comes from `guild` or the `X-Sharpen-Guild` header and the actor from the session,
 * as the other signed-in web routes do; nothing in the query names the person, so "me" is always the caller.
 */
export async function playerRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  const read = readOf(url.pathname);
  if (!read) return null;
  if (request.method !== "GET") return jsonError("Method not allowed.", 405);
  const guildId =
    url.searchParams.get("guild") || request.headers.get("X-Sharpen-Guild");
  if (!isSnowflake(guildId)) return jsonError("Choose a Discord server.");
  let actor: NonNullable<Awaited<ReturnType<typeof guildActor>>>;
  let csrf: string;
  try {
    const session = await loginSession(request, env);
    if (!session) return jsonError("Sign in with Discord.", 401);
    const found = await guildActor(session, guildId, env);
    if (!found) {
      await forgetServers(session, env);
      return jsonError("Discord server access required.", 403);
    }
    actor = found;
    csrf = session.csrf;
  } catch {
    return jsonError("Unable to verify Discord membership.", 503);
  }
  const workshop = env.WORKSHOPS.getByName(guildId);
  await workshop.bootstrap(guildId);
  const params: Record<string, string> = {};
  for (const [key, value] of url.searchParams)
    if (key !== "guild" && key !== "id") params[key] = value;
  if (read.id !== undefined) params.id = read.id;
  // A refusal while Teams is off is thrown by the Workshop, as for the other web reads.
  const view = await workshop.player(actor, read.view, params);
  if (!view) return jsonError("Not found.", 404);
  return Response.json({ ...view, csrf, guildId });
}
