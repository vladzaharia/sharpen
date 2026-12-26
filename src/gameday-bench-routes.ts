import {
  authenticate,
  chargeReads,
  GUILD_CHOICE_UNITS,
  validJsonWrite,
} from "./auth";
import { guildChoices } from "./channel-permissions";
import type { Env } from "./env";
import { InputError } from "./model";
import { jsonObject } from "./request-body";
import { sessionWorkshop } from "./review/access";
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
  "/api/gameday/bench/lineup-channel",
]);
const WRITES = new Set([
  "/api/gameday/bench/action",
  "/api/gameday/bench/subs",
  "/api/gameday/bench/events",
  "/api/gameday/bench/people",
  "/api/gameday/bench/league",
  "/api/gameday/bench/goals",
]);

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
  const auth = await authenticate(request, env, url, false, () =>
    refusal("This page is out of date.", "stale-page"),
  );
  if (auth instanceof Response) return auth;
  const { guildId } = auth;
  const workshop = sessionWorkshop(env, auth.session, guildId);
  await workshop.bootstrap(guildId);
  const off = await workshop.teamRefusal();
  if (off) return refusal(off, "teams-off");
  const { actor } = auth;
  if (writing) {
    if (!(await validJsonWrite(request, env, auth.csrf)))
      return refusal("This page is out of date.", "stale-page");
    let payload: Record<string, unknown>;
    try {
      payload = await jsonObject(
        request,
        100_000,
        "Couldn’t read that. Try again.",
      );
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
              : url.pathname === "/api/gameday/bench/goals"
                ? await workshop.gamedayGoalAction(actor, payload)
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
  if (url.pathname === "/api/gameday/bench/lineup-channel") {
    const id = await workshop.lineupChannel(actor, {
      team,
      game: query("game"),
    });
    let name: string | null = null;
    if (id) {
      await chargeReads(env, auth.session, GUILD_CHOICE_UNITS);
      // Discord could not be asked: nothing is said about where it goes.
      const choices = guildChoices(
        await workshop.guildLists(guildId),
        guildId,
        actor,
        false,
      );
      name =
        [...(choices?.channels ?? []), ...(choices?.forums ?? [])].find(
          (channel) => channel.id === id,
        )?.name ?? null;
    }
    return Response.json({ channel: name });
  }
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
