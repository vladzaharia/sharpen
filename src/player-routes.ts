import { authenticate } from "./auth";
import type { Env } from "./env";
import { calendarFile } from "./player/calendar-file";
import type { PlayerGames, PlayerView } from "./player/views";
import { sessionWorkshop } from "./review/access";

/** The person's games ahead as a file for their own calendar: the games read, drawn differently. */
const CALENDAR = "/api/player/calendar.ics";

const jsonError = (error: string, status = 400, code?: string) =>
  Response.json({ error, code }, { status });

/** Which read a path asks for, and the id in it. */
function readOf(path: string): { view: PlayerView; id?: string } | null {
  if (path === "/api/player") return { view: "home" };
  if (path === "/api/player/games" || path === CALENDAR)
    return { view: "games" };
  if (path === "/api/player/me") return { view: "me" };
  if (path === "/api/player/ice") return { view: "ice" };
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
  const auth = await authenticate(request, env, url);
  if (auth instanceof Response) return auth;
  const { actor, csrf, guildId } = auth;
  const workshop = sessionWorkshop(env, auth.session, guildId);
  await workshop.bootstrap(guildId);
  const file = url.pathname === CALENDAR;
  const params: Record<string, string> = {};
  // The file is always everything ahead: no filter of the query reaches its read.
  for (const [key, value] of file ? [] : url.searchParams)
    if (key !== "guild" && key !== "id") params[key] = value;
  if (read.id !== undefined) params.id = read.id;
  // Skates and ice need no team. A refusal the Workshop throws has no code, so the rest ask first.
  const teamless =
    read.view === "ice" ||
    read.view === "sharpening" ||
    (read.view === "schedule" && params.types === "sharpening");
  const off = teamless ? null : await workshop.teamRefusal();
  if (off) return jsonError(off, 403, "teams-off");
  const view = await workshop.player(actor, read.view, params);
  if (!view)
    return jsonError(
      "Not found.",
      404,
      read.view === "game" ? "unknown-game" : undefined,
    );
  if (file)
    return new Response(
      calendarFile(view as PlayerGames, { guildId, origin: url.origin }),
      {
        headers: {
          "Content-Type": "text/calendar; charset=utf-8",
          "Content-Disposition": 'attachment; filename="games.ics"',
          "Cache-Control": "private, no-store",
        },
      },
    );
  return Response.json({ ...view, csrf, guildId });
}
