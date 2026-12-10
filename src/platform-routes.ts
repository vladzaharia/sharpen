import { loginSession, validCsrf, validOrigin } from "./auth";
import { DiscordError, discordRequest } from "./discord";
import type { Env } from "./env";
import { InputError } from "./model";
import { isSnowflake } from "./protocol";
import { LEAGUE_SOURCE_IDS } from "./team/league/sources";

const PAGE = /^\/platform(?:\/audit|\/servers\/\d{17,20})?$/;
const SERVER =
  /^\/api\/platform\/servers\/(\d{17,20})(?:\/([a-z]+(?:\/[a-z]+)?))?$/;
const WRITES = ["suspend", "resume", "remove", "retry/posts", "retry/notices"];

/** The Discord user ids in `PLATFORM_OPERATORS`, read from the secret on every request. Empty or absent means nobody. */
export const platformOperators = (env: Env) =>
  new Set(
    (env.PLATFORM_OPERATORS ?? "")
      .split(/[\s,]+/)
      .filter((id) => isSnowflake(id)),
  );

/**
 * The signed-in operator, from the `sharpen_session` cookie alone: an Activity token, a server
 * role and anything in the request's body, headers or query name nobody. Null for everyone else.
 */
export async function requirePlatformOperator(request: Request, env: Env) {
  const operators = platformOperators(env);
  if (!operators.size) return null;
  const session = await loginSession(request, env, true).catch(() => null);
  return session && !session.audience && operators.has(session.id)
    ? session
    : null;
}

const target = (path: string) => {
  const match = SERVER.exec(path);
  return match && { guildId: match[1] ?? "", action: match[2] ?? "" };
};
/** Today's league requests across every source, or null when no source answers. */
async function leagueUse(env: Env, guildId: string) {
  const uses = await Promise.all(
    LEAGUE_SOURCE_IDS.map((source) =>
      env.LEAGUE_FEEDS.getByName(source)
        .status(guildId)
        .then(({ server }) => server)
        .catch(() => null),
    ),
  );
  const answered = uses.filter((use) => use !== null);
  return answered.length
    ? {
        sent: answered.reduce((total, use) => total + use.sent, 0),
        budget: answered.reduce((total, use) => total + use.budget, 0),
      }
    : null;
}
const notFound = () => Response.json({ error: "Not found." }, { status: 404 });
const json = (body: unknown) => Response.json(body);

/**
 * `/platform` pages and `/api/platform/*`. Null leaves the request to the ordinary routes, which
 * answer a path nobody serves. Everyone who is not an operator gets the same 404.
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
  if (!session) return api ? notFound() : null;
  if (page)
    return request.method === "GET" && PAGE.test(url.pathname)
      ? env.ASSETS.fetch(new Request(new URL("/index.html", url)))
      : null;
  const directory = env.WORKSHOPS.getByName("member-directory");
  if (request.method === "GET") {
    if (url.pathname === "/api/platform/servers")
      return json({
        csrf: session.csrf,
        servers: await directory.platformServers(),
      });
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
  if (!(await directory.platformServer(guildId))) return notFound();
  const workshop = env.WORKSHOPS.getByName(guildId);
  if (action === "suspend" || action === "resume")
    return json(
      await workshop.platformSuspend(action === "suspend", session.id),
    );
  if (action === "retry/posts" || action === "retry/notices")
    return json(
      await workshop.platformRetry(
        action === "retry/posts" ? "posts" : "notices",
        session.id,
      ),
    );
  // The audit row comes first, so a leave is never unrecorded.
  await directory.recordPlatformAction({
    operatorId: session.id,
    action: "remove",
    guildId,
  });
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
      console.error(
        JSON.stringify({
          event: "platform_action_failed",
          operator: session.id,
          action: "remove",
          guild: guildId,
        }),
      );
      throw new InputError("Couldn’t remove Sharpen from this server.");
    }
  }
  await directory.platformRemoved(guildId);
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
