import {
  type LoginSession,
  loginSession,
  readCookie,
  sessionToken,
  validCsrf,
  validOrigin,
} from "./auth";
import { readCursor } from "./core/platform";
import { DiscordError, discordRequest } from "./discord";
import type { Env } from "./env";
import { InputError } from "./model";
import { isSnowflake } from "./protocol";
import { LEAGUE_SOURCE_IDS, LEAGUE_SOURCES } from "./team/league/sources";

const PAGE = /^\/platform(?:\/audit|\/servers\/\d{17,20})?$/;
const SERVER =
  /^\/api\/platform\/servers\/(\d{17,20})(?:\/([a-z]+(?:\/[a-z]+)?))?$/;
const WRITES = [
  "suspend",
  "resume",
  "remove",
  "retry/posts",
  "retry/notices",
  "forget",
];

/** The Discord user ids in `PLATFORM_OPERATORS`, read from the secret on every request. Empty or absent means nobody. */
export const platformOperators = (env: Env) =>
  new Set(
    (env.PLATFORM_OPERATORS ?? "")
      .split(/[\s,]+/)
      .filter((id) => isSnowflake(id)),
  );

/**
 * The signed-in operator, from the session cookie alone: an Activity token, a server
 * role and anything in the request's body, headers or query name nobody. Null for everyone else.
 */
export async function requirePlatformOperator(request: Request, env: Env) {
  const operators = platformOperators(env);
  if (!operators.size) return null;
  // An Activity token never counts, and the signed cookie is read before any lookup: a visitor
  // who is not an operator costs nothing more than an unknown path does.
  if (/^Bearer /.test(request.headers.get("Authorization") ?? "")) return null;
  const peek = await readCookie<LoginSession>(
    sessionToken(request),
    env.SESSION_SECRET,
  );
  if (!peek || peek.audience || !operators.has(peek.id)) return null;
  const session = await loginSession(request, env, true).catch(() => null);
  return session && !session.audience && operators.has(session.id)
    ? session
    : null;
}

const target = (path: string) => {
  const match = SERVER.exec(path);
  return match && { guildId: match[1] ?? "", action: match[2] ?? "" };
};
/** Today's league requests of one server, for each source that answers. */
async function leagueUse(env: Env, guildId: string) {
  const uses = await Promise.all(
    LEAGUE_SOURCE_IDS.map((id) =>
      env.LEAGUE_FEEDS.getByName(id)
        .status(guildId)
        .then(({ server }) => ({
          id,
          name: LEAGUE_SOURCES[id].name,
          sent: server.sent,
          budget: server.budget,
        }))
        .catch(() => null),
    ),
  );
  return uses.filter((use) => use !== null);
}
const notFound = () => Response.json({ error: "Not found." }, { status: 404 });
const json = (body: unknown) => Response.json(body);

const refused = (message: string) =>
  Response.json({ error: message }, { status: 400 });
const typeName = "Type the server name.";

/**
 * `/platform` pages and `/api/platform/*`. Null leaves the request to the ordinary routes, which
 * answer a path nobody serves. Everyone who is not an operator gets exactly that answer.
 */
export async function platformRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  const api =
    url.pathname === "/api/platform" ||
    url.pathname.startsWith("/api/platform/");
  const page =
    url.pathname === "/platform" || url.pathname.startsWith("/platform/");
  if (!api && !page) return null;
  const session = await requirePlatformOperator(request, env);
  if (!session) return null;
  if (page)
    return request.method === "GET" && PAGE.test(url.pathname)
      ? env.ASSETS.fetch(new Request(new URL("/index.html", url)))
      : null;
  const directory = env.WORKSHOPS.getByName("member-directory");
  if (request.method === "GET") {
    if (url.pathname === "/api/platform/servers") {
      const after = url.searchParams.get("after");
      if (after !== null)
        try {
          readCursor(after);
        } catch {
          return refused("Choose a page of servers.");
        }
      return json({
        csrf: session.csrf,
        ...(await directory.platformServers(after)),
      });
    }
    if (url.pathname === "/api/platform/audit")
      return json({
        csrf: session.csrf,
        audit: await directory.platformAudit(),
      });
    const read = target(url.pathname);
    if (!read || read.action) return notFound();
    const server = await directory.platformServer(read.guildId);
    if (!server) return notFound();
    const [live, league] = await Promise.all([
      env.WORKSHOPS.getByName(server.id)
        .platformSummary()
        .catch(() => null),
      leagueUse(env, server.id),
    ]);
    return json({ csrf: session.csrf, server, live, league });
  }
  const write = target(url.pathname);
  if (request.method !== "POST" || !write || !WRITES.includes(write.action))
    return notFound();
  if (
    !validOrigin(request, env) ||
    !(await validCsrf(request, session.csrf)) ||
    !request.headers.get("Content-Type")?.startsWith("application/json")
  )
    return Response.json(
      { error: "Invalid request origin or CSRF token." },
      { status: 403 },
    );
  const { guildId, action } = write;
  const found = await directory.platformServer(guildId);
  if (!found) return notFound();
  const workshop = env.WORKSHOPS.getByName(guildId);
  if (
    action === "resume" ||
    action === "retry/posts" ||
    action === "retry/notices"
  ) {
    if (action === "resume")
      return json(await workshop.platformSuspend(false, session.id));
    return json(
      await workshop.platformRetry(
        action === "retry/posts" ? "posts" : "notices",
        session.id,
      ),
    );
  }
  const body: unknown = await request.json().catch(() => null);
  if (action === "forget")
    return json(
      await workshop.platformForget(
        body && typeof body === "object" && "personId" in body
          ? String(body.personId)
          : "",
        session.id,
      ),
    );
  // A pause and a remove need the server's name, as the dialog asks for it.
  const typed =
    body && typeof body === "object" && "name" in body ? body.name : null;
  if (typeof typed !== "string" || typed.trim() !== (found.name ?? found.id))
    return refused(typeName);
  if (action === "suspend")
    return json(await workshop.platformSuspend(true, session.id));
  // Already gone: nothing to record and nothing to send.
  if (found.removedAt) return json({ removed: true });
  // The server is paused and the audit row written before Sharpen leaves, so its object does no
  // more work: a post or notice that fails after the bot is gone would be lost, not kept. A
  // Remove that arrives while another is under way is that one's to finish.
  if (!(await workshop.platformLeave(session.id)))
    return json({ removed: true });
  try {
    await discordRequest(
      "DELETE",
      `/users/@me/guilds/${guildId}`,
      undefined,
      env.DISCORD_BOT_TOKEN,
    );
  } catch (error) {
    // Discord no longer lists the server: the bot is already gone.
    if (!(error instanceof DiscordError && error.status === 404)) {
      await directory.recordPlatformAction({
        operatorId: session.id,
        action: "remove-failed",
        guildId,
      });
      await workshop.platformLeaveEnded();
      console.error(
        JSON.stringify({
          event: "platform_action_failed",
          operator: session.id,
          action: "remove",
          guild: guildId,
        }),
      );
      throw new InputError(
        "Couldn’t remove Sharpen from this server. It stays paused.",
      );
    }
  }
  await directory.platformRemoved(guildId);
  await workshop.platformLeaveEnded();
  console.log(
    JSON.stringify({
      event: "platform_action",
      operator: session.id,
      action: "remove",
      guild: guildId,
    }),
  );
  return json({ removed: true });
}
