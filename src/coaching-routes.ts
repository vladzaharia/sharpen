import { waitInWindow } from "./accounts/rate";
import {
  authenticate,
  secretMatches,
  tooManyRequests,
  validJsonWrite,
  validOrigin,
} from "./auth";
import { tryIn } from "./core/game-clock";
import type { Env } from "./env";
import { InputError } from "./errors";
import {
  changed,
  crowded,
  figuresResponse,
  missing,
  movieResponse,
  replayResponse,
  seasonResponse,
} from "./replay-route";
import { jsonObject } from "./request-body";
import { sessionWorkshop } from "./review/access";
import { stillsResponse } from "./stills-route";
import { ratingWrite } from "./team/coaching/ratings";
import type {
  FiguresAnswer,
  SeasonAnswer,
} from "./team/coaching/record/figures";
import type { RecordGrant } from "./team/coaching/record/grant";
import { madeIn } from "./team/coaching/record/making";
import { readsAnHour } from "./team/coaching/record/places";
import type { HoneSurface } from "./team/coaching/service";
import { stillAsks } from "./team/coaching/stills";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const bad = (error: string, status = 400) =>
  Response.json({ error }, { status, headers });
const denied = () => bad("This page is out of date.", 403);
const success = (result: unknown) => Response.json(result, { headers });

export async function coachingRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  const match =
    /^\/api\/(player|gameday|team)\/hone(?:\/(clip|upload|video|replay|figures(?:\/season)?|stills|goalie|ice|privacy|number|taps|rating))?$/.exec(
      url.pathname,
    );
  if (!match) return null;
  const surface = match[1] as HoneSurface,
    resource = match[2];
  const playback =
    resource === "clip" ||
    resource === "replay" ||
    resource === "figures" ||
    resource === "figures/season" ||
    resource === "stills";
  const camera = resource === "goalie";
  const upload = camera || resource === "upload";
  if (
    resource &&
    resource !== "rating" &&
    (playback ||
    camera ||
    resource === "taps" ||
    resource === "ice" ||
    resource === "privacy"
      ? surface === "team"
      : surface !== "gameday")
  )
    return bad("Unavailable.", 404);
  const method = request.method;
  if (
    !(method === "GET" && resource !== "upload" && resource !== "rating") &&
    !(method === "POST" && !playback)
  )
    return bad("Method not allowed.", 405);
  const binary =
    upload &&
    method === "POST" &&
    request.headers.get("Content-Type") === "application/octet-stream";
  const auth = await authenticate(
    request,
    env,
    url,
    playback || binary ? "media" : false,
    denied,
  );
  if (auth instanceof Response) return auth;
  const { guildId, session, actor, csrf } = auth;
  if (resource && session.audience === "review")
    return bad("Game film is unavailable.", 403);
  let body: Record<string, unknown> | undefined;
  if (binary) {
    if (
      !validOrigin(request, env) ||
      !(await secretMatches(request.headers.get("X-CSRF-Token"), csrf))
    )
      return denied();
    if (!request.body || request.headers.has("Content-Encoding"))
      return bad("Choose a recording.");
    body = {
      action: "part",
      id: url.searchParams.get("id"),
      part: Number(url.searchParams.get("part")),
      team: url.searchParams.get("team"),
      bytes: Number(request.headers.get("Content-Length")),
    };
  } else if (method === "POST") {
    if (!(await validJsonWrite(request, env, csrf))) return denied();
    try {
      body = await jsonObject(request, 32768);
    } catch (e) {
      return bad(e instanceof InputError ? e.message : "Check the request.");
    }
    if (upload && body.action === "part") return bad("Choose a recording.");
  }
  const rating = body && resource === "rating" ? ratingWrite(body) : undefined;
  if (resource === "rating" && !rating) return bad("Check the request.");
  // A number's address says whose film it is, also for a change: its body is the change alone.
  const team =
    body && resource !== "number" && resource !== "taps"
      ? body.team
      : url.searchParams.get("team");
  const workshop = sessionWorkshop(env, session, guildId);
  await workshop.bootstrap(guildId);
  // Private movies expose no validators, so an If-Range cannot match.
  const range = request.headers.has("If-Range")
    ? null
    : request.headers.get("Range");
  // Which reading of the film the page has.
  const make = url.searchParams.get("make");
  const readsRecord =
    resource === "figures" ||
    resource === "number" ||
    resource === "taps" ||
    (resource === "replay" &&
      (url.searchParams.has("record") || url.searchParams.has("minute")));
  // A record's files and minutes, a game's figures, its numbers and its questions count together, by person. A season's figures,
  // the film, its tracks and the stills do not.
  const wait =
    readsRecord &&
    (await waitInWindow(env, `record:${actor.id}`, readsAnHour, 3_600_000));
  if (wait) return tooManyRequests(wait, tryIn(wait * 1000));
  if (rating) {
    const reply = await workshop.honeRate(actor, surface, team, rating);
    if (reply.result) return success(reply.result);
    if (reply.wait) return tooManyRequests(reply.wait, reply.error);
    return reply.denied || !reply.error ? missing() : bad(reply.error);
  }
  if (resource === "replay") {
    const query = url.searchParams;
    const id = query.get("id") ?? "";
    // The call's own types widen a row to a plain list.
    const granted = async () =>
      (await workshop.honeRecord(actor, surface, team, id)).result as
        | RecordGrant
        | undefined;
    if (readsRecord) {
      const answer = await workshop.honeRecordAnswer(
        actor,
        surface,
        team,
        id,
        url.search,
      );
      return answer instanceof Response ? answer : missing();
    }
    const reply = await workshop.honeMedia(actor, surface, team, {
      kind: "replay",
      id,
      goals: query.get("goals") === "1",
    });
    const loc =
      reply.result && "replay" in reply.result
        ? reply.result.replay
        : undefined;
    const grant =
      loc && ["tracks", "motion", "sightings"].some((k) => query.has(k))
        ? await granted()
        : undefined;
    // Another reading took the place between the two calls.
    if (loc && grant && grant.prefix !== madeIn(loc)) return changed();
    return replayResponse(env.HONE_FILM, loc, query, range, grant);
  }
  if (resource === "figures/season") {
    return seasonResponse(
      url.searchParams,
      async (of) =>
        (await workshop.honeSeasonFigures(actor, surface, team, of)).result as
          | SeasonAnswer
          | "busy"
          | undefined,
    );
  }
  if (resource === "figures") {
    const id = url.searchParams.get("id") ?? "";
    return figuresResponse(
      url.searchParams,
      // The call's own types widen a pair to a plain list.
      async (sweater) =>
        (await workshop.honeFigures(actor, surface, team, id, sweater, make))
          .result as FiguresAnswer | "busy" | "changed" | undefined,
    );
  }
  if (resource === "number") {
    const id = url.searchParams.get("id") ?? "";
    const reply = await workshop.honeNumber(
      ...([actor, surface, team, id, body, make] as const),
    );
    if (reply.result === "busy") return crowded();
    if (reply.result === "changed") return changed();
    // Someone who may not ask is answered as if there were nothing there.
    if (reply.denied) return missing();
    if (reply.error) return bad(reply.error);
    return reply.result ? success(reply.result) : missing();
  }
  if (resource === "taps") {
    const id = url.searchParams.get("id") ?? "";
    const reply = await workshop.honeTaps(
      ...([actor, surface, team, id, body, make] as const),
    );
    if (reply.result === "busy") return crowded();
    if (reply.result === "changed") return changed();
    if (reply.denied) return missing();
    if (reply.error) return bad(reply.error);
    return reply.result ? success(reply.result) : missing();
  }
  if (resource === "stills") {
    const lists = url.searchParams.getAll("ids");
    const asks = lists.length === 1 ? stillAsks(lists[0] ?? "") : undefined;
    if (!asks) return bad("Check the request.");
    const reply = await workshop.honeMedia(actor, surface, team, {
      kind: "stills",
      asks,
    });
    return reply.result && "stills" in reply.result && reply.result.stills
      ? stillsResponse(env.HONE_FILM, reply.result.stills)
      : bad("Film unavailable.", 404);
  }
  if (resource === "clip") {
    const id = url.searchParams.get("id") ?? "";
    const reply = await workshop.honeMedia(actor, surface, team, {
      kind: "clip",
      id,
    });
    if (!reply.result || !("key" in reply.result) || !reply.result.key)
      return bad("Clip unavailable.", 404);
    return (
      (await movieResponse(env.HONE_FILM, reply.result.key, range)) ??
      bad("Clip unavailable.", 404)
    );
  }
  if (resource === "privacy") {
    const reply = await workshop.honePrivacy(
      actor,
      surface === "gameday" ? surface : "player",
      body,
    );
    if (reply.error) return bad(reply.error, reply.denied ? 403 : 400);
    return success(reply.result);
  }
  if (resource === "ice") {
    const reply = await workshop.honeIce(actor, surface, team, body);
    if (reply.error) return bad(reply.error, reply.denied ? 403 : 400);
    return success(reply.result);
  }
  if (resource === "video") {
    const reply = await workshop.honeVideo(
      actor,
      team,
      body,
      url.searchParams.get("opponent") ?? undefined,
      url.searchParams.has("count")
        ? Number(url.searchParams.get("count"))
        : undefined,
    );
    if (reply.error) return bad(reply.error, reply.denied ? 403 : 400);
    return success(reply.result);
  }
  if (upload) {
    if (!camera && !body) return bad("Choose a recording.");
    const reply = await workshop.honeMedia(
      actor,
      surface,
      team,
      body && !camera
        ? { kind: "upload", body }
        : {
            kind: "goalie",
            body,
            gameId: url.searchParams.get("game") ?? undefined,
            sessionId: url.searchParams.get("session") ?? undefined,
          },
    );
    if (!reply.result) return bad(reply.error, reply.denied ? 403 : 400);
    if ("ticket" in reply.result) {
      if (!binary || !request.body) return bad("Choose a recording.");
      const { ticket } = reply.result;
      const pending = env.HONE_FILM.resumeMultipartUpload(
        ticket.key,
        ticket.uploadId,
      );
      const part = await pending.uploadPart(ticket.part, request.body);
      const confirm = await workshop.honeMedia(actor, surface, team, {
        kind: camera ? "goalieReceipt" : "receipt",
        id: ticket.id,
        part,
      });
      if (!confirm.result)
        return bad(confirm.error, confirm.denied ? 403 : 400);
      return success({ ok: true });
    }
    if (
      "key" in reply.result ||
      "replay" in reply.result ||
      "stills" in reply.result
    )
      return bad("Upload unavailable.", 403);
    return success(reply.result);
  }
  const games =
    method === "GET" && surface !== "team" && session.audience !== "review"
      ? url.searchParams.getAll("game")
      : [];
  const result = await workshop.honePanel(
    actor,
    surface,
    team,
    body,
    games.length === 1 ? games[0] : undefined,
  );
  if (result.error) return bad(result.error, result.denied ? 403 : 400);
  return success({ ...result.result, csrf, guildId });
}
