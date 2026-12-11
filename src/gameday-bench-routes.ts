import { guildActor, loginSession, validCsrf, validOrigin } from "./auth";
import type { Env } from "./env";
import { InputError } from "./model";
import { isSnowflake } from "./protocol";
import { REFUSAL_STATUS, type RefusalCode } from "./team/gameday";

/**
 * Game Day's bench routes (P09b): duties, subs, the waitlist, phones, reliability and team events.
 * Every one names its team (`team`), and the Workshop opens that team through the one Game Day access
 * check. The server is named by `guild` (query) or `X-Sharpen-Guild`, as in the other `/api/gameday/*` routes.
 */

const refusal = (error: string, code: RefusalCode, field?: string) =>
  Response.json(
    { error, code, ...(field ? { field } : {}) },
    { status: REFUSAL_STATUS[code] },
  );

const READS = new Set([
  "/api/gameday/bench/duties",
  "/api/gameday/bench/subs",
  "/api/gameday/bench/waitlist",
  "/api/gameday/bench/phone",
  "/api/gameday/bench/reliability",
  "/api/gameday/bench/events",
]);
const WRITES = new Set([
  "/api/gameday/bench/action",
  "/api/gameday/bench/subs",
  "/api/gameday/bench/events",
  "/api/gameday/bench/people",
  "/api/gameday/bench/league",
]);

/** A JSON object body, at most 100 kB; anything else is a bad-input refusal. */
async function body(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  let data: unknown;
  try {
    if (text.length > 100_000) throw new Error("large");
    data = JSON.parse(text);
  } catch {
    throw new InputError("Couldn’t read that. Try again.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new InputError("Couldn’t read that. Try again.");
  return data as Record<string, unknown>;
}

export async function gamedayBenchRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!READS.has(url.pathname) && !WRITES.has(url.pathname)) return null;
  const writing = request.method === "POST";
  if (
    !(writing ? WRITES : request.method === "GET" ? READS : new Set()).has(
      url.pathname,
    )
  )
    return Response.json({ error: "Method not allowed." }, { status: 405 });
  const guildId =
    url.searchParams.get("guild") || request.headers.get("X-Sharpen-Guild");
  if (!isSnowflake(guildId))
    return Response.json(
      { error: "Choose a Discord server." },
      { status: 400 },
    );
  let auth: {
    actor: NonNullable<Awaited<ReturnType<typeof guildActor>>>;
    csrf: string;
  };
  try {
    const session = await loginSession(request, env);
    if (!session)
      return Response.json({ error: "Sign in with Discord." }, { status: 401 });
    const actor = await guildActor(session, guildId, env);
    if (!actor)
      return Response.json(
        { error: "Discord server access required." },
        { status: 403 },
      );
    auth = { actor, csrf: session.csrf };
  } catch {
    return Response.json(
      { error: "Unable to verify Discord membership." },
      { status: 503 },
    );
  }
  const workshop = env.WORKSHOPS.getByName(guildId);
  await workshop.bootstrap(guildId);
  const off = await workshop.teamRefusal();
  if (off) return refusal(off, "teams-off");
  const { actor } = auth;
  if (writing) {
    if (
      !validOrigin(request, env) ||
      !(await validCsrf(request, auth.csrf)) ||
      !request.headers.get("Content-Type")?.startsWith("application/json")
    )
      return refusal("This page is out of date.", "stale-page");
    let payload: Record<string, unknown>;
    try {
      payload = await body(request);
    } catch (error) {
      if (error instanceof InputError)
        return refusal(error.message, "bad-input");
      throw error;
    }
    const outcome =
      url.pathname === "/api/gameday/bench/action"
        ? await workshop.gamedayBenchAction(actor, payload)
        : url.pathname === "/api/gameday/bench/subs"
          ? await workshop.gamedaySubAction(actor, payload)
          : url.pathname === "/api/gameday/bench/people"
            ? await workshop.gamedayPeopleAction(actor, payload)
            : url.pathname === "/api/gameday/bench/league"
              ? await workshop.gamedayLeagueAction(actor, payload)
              : await workshop.gamedayEventAction(actor, payload);
    if ("error" in outcome)
      return refusal(outcome.error, outcome.code, outcome.field);
    return Response.json(outcome.result);
  }
  const query = (name: string) => url.searchParams.get(name);
  const team = query("team");
  const epoch = (name: string) => {
    const value = query(name);
    return value !== null && /^-?\d+$/.test(value) ? Number(value) : null;
  };
  if (url.pathname === "/api/gameday/bench/phone")
    return Response.json(
      await workshop.playerPhone(actor, { team, person: query("person") }),
      { headers: { "Cache-Control": "no-store" } },
    );
  const read =
    url.pathname === "/api/gameday/bench/duties"
      ? await workshop.gamedayDuties(actor, { team, game: query("game") })
      : url.pathname === "/api/gameday/bench/subs"
        ? await workshop.gamedaySubs(actor, { team, game: query("game") })
        : url.pathname === "/api/gameday/bench/waitlist"
          ? await workshop.gamedayWaitlist(actor, { team, game: query("game") })
          : url.pathname === "/api/gameday/bench/reliability"
            ? await workshop.playerReliability(actor, {
                team,
                person: query("person"),
              })
            : await workshop.gamedayEvents(actor, {
                team,
                from: epoch("from"),
                to: epoch("to"),
              });
  if (read.code) return refusal(read.error, read.code);
  return Response.json({
    ...read.view,
    timeZone: read.timeZone,
    csrf: auth.csrf,
    guildId,
    viewer: read.viewer,
  });
}
