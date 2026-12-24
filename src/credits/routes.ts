import { authenticate } from "../auth";
import type { Env } from "../env";
import { sessionWorkshop } from "../review/access";

export function creditPage(url: URL) {
  const month = url.searchParams.get("month") ?? undefined;
  const before = url.searchParams.has("before")
    ? Number(url.searchParams.get("before"))
    : undefined;
  if (
    (month !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) ||
    (before !== undefined && (!Number.isSafeInteger(before) || before < 1))
  )
    return null;
  return { month, before };
}

export function creditJson(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function creditRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  const surface =
    url.pathname === "/api/player/credits"
      ? "player"
      : url.pathname === "/api/gameday/credits"
        ? "gameday"
        : null;
  if (!surface) return null;
  const writing = surface === "gameday" && request.method === "POST";
  if (request.method !== "GET" && !writing)
    return creditJson({ error: "Method not allowed." }, 405);
  const auth = await authenticate(request, env, url, true);
  if (auth instanceof Response) return auth;
  if (writing) {
    const { guildId, session, actor } = auth;
    const body = await request
      .json<{ team?: unknown; filmAuto?: unknown } | null>()
      .catch(() => null);
    const workshop = sessionWorkshop(env, session, guildId);
    await workshop.bootstrap(guildId);
    const reply = await workshop.filmAutoSwitch(
      actor,
      body?.team,
      body?.filmAuto,
    );
    return "error" in reply
      ? creditJson({ error: reply.error }, reply.status)
      : creditJson(reply.result);
  }
  const page = creditPage(url);
  if (!page) return creditJson({ error: "Choose a month." }, 400);
  const { guildId, session, actor } = auth;
  const workshop = sessionWorkshop(env, session, guildId);
  await workshop.bootstrap(guildId);
  const reply = await workshop.extraUsage(
    actor,
    surface,
    url.searchParams.get("team"),
    page,
  );
  return "error" in reply
    ? creditJson({ error: reply.error }, reply.status)
    : creditJson(reply.result);
}
