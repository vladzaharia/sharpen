import { activitySession } from "../accounts/session";
import { authenticate, requestedGuild } from "../auth";
import type { Env } from "../env";
import { InputError } from "../errors";
import { hostMode, hostRole } from "../hosts";
import { isJsonRequest, jsonObject } from "../request-body";
import { sessionWorkshop } from "../review/access";
import { activityCommand } from "./activities";
import { deviceAppAt, deviceScope } from "./model";
import {
  type Preferences,
  planned,
  readPreferences,
  refreshOptions,
} from "./planner";

const headers = { "Cache-Control": "private, no-store" };

export async function agendaRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  const app = deviceAppAt(url.pathname);
  if (!app) return null;
  if (request.method !== "GET" && request.method !== "POST")
    return Response.json(
      { error: "Method not allowed." },
      { status: 405, headers },
    );
  const denied = (code?: "not-yours") =>
    Response.json(
      { error: "Calendar unavailable.", code },
      { status: 403, headers },
    );
  // The session or what it asks for is another person's or server's: a phone lets its plan go.
  const foreign = () => denied("not-yours");
  if (hostMode(url.hostname) !== "single" && hostRole(url.hostname) !== app)
    return denied();
  // A background refresh carries no CSRF token; what it sends instead is checked first.
  if (
    request.method === "POST" &&
    (!isJsonRequest(request) ||
      request.headers.get("X-Sharpen-Refresh") !== "1" ||
      request.headers.get("X-Sharpen-Guild") !== requestedGuild(request, url) ||
      (request.headers.has("Origin") &&
        request.headers.get("Origin") !== url.origin))
  )
    return denied();
  const auth = await authenticate(request, env, url, false, null);
  if (auth instanceof Response) return auth;
  if (auth.session.audience && auth.session.audience !== "review")
    return foreign();
  const { actor, guildId } = auth;
  // An opt-in background refresh is a read. No stored settings or team state
  // are changed. Keep the user's timing choices out of URLs and access logs.
  let settings: Preferences | undefined;
  if (request.method === "POST") {
    try {
      const body = await jsonObject(request, 16384);
      if (body.scope !== deviceScope(guildId, actor.id)) return foreign();
      const action = request.headers.get("X-Sharpen-Activity");
      if (action !== null) {
        // A browser or an embedded Discord activity cannot enrol a device.
        if (
          request.headers.has("Origin") ||
          request.headers.has("Sec-Fetch-Site")
        )
          return denied();
        const command = activityCommand(action, body);
        if (!command)
          return Response.json(
            { error: "Invalid activity." },
            { status: 400, headers },
          );
        if (auth.session.audience === "review")
          return new Response(null, { status: 204, headers });
        const session = activitySession(request);
        if (!session) return foreign();
        const workshop = sessionWorkshop(env, auth.session, guildId);
        await workshop.bootstrap(guildId);
        const accepted = await workshop.followActivity(
          actor,
          app,
          session,
          auth.session.expires,
          command,
        );
        return accepted
          ? new Response(null, { status: 204, headers })
          : denied();
      }
      if (typeof body.refresh !== "string" || body.refresh.length > 8192)
        throw new InputError("Invalid calendar choices.");
      settings = readPreferences(body.refresh, app);
      // Accept the old canonical request on upgrade. The returned Rally
      // snapshot always uses team calendar filters only.
      if (
        refreshOptions(settings, app) !== body.refresh &&
        (app !== "gameday" || refreshOptions(settings) !== body.refresh)
      )
        throw new InputError("Invalid calendar choices.");
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return Response.json(
        { error: "Refresh in the app." },
        { status: 400, headers },
      );
    }
  }
  const workshop = sessionWorkshop(env, auth.session, guildId);
  await workshop.bootstrap(guildId);
  const data = await workshop.mobileAgenda(actor, app);
  // Teams off is not a lost seat: the phone keeps what was chosen for the plan.
  const off = !data && app === "gameday" && (await workshop.teamRefusal());
  if (off)
    return Response.json(
      { code: "teams-off", error: off },
      { status: 403, headers },
    );
  if (!data && app === "gameday")
    return Response.json(
      {
        code: "rally-seat",
        error: "Team schedules are for captains and alternates.",
      },
      { status: 403, headers },
    );
  // No agenda at all says nothing about the person: the server's own record is missing.
  if (!data) return denied();
  if (data.guild !== guildId) return foreign();
  const agenda = {
    ...data,
    expires: Math.min(data.expires, auth.session.expires),
  };
  return Response.json(settings ? planned(agenda, settings) : agenda, {
    headers,
  });
}
