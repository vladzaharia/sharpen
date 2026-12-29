import { constantTimeEqual } from "better-auth/crypto";
import {
  personAccount,
  publicAccount,
  searchAccounts,
} from "./accounts/directory";
import { signOutEverywhere } from "./accounts/events";
import { ACCOUNT_METHODS } from "./accounts/methods";
import { removeMethod } from "./accounts/remove";
import { appDocument } from "./app-install";
import { accessUnavailable, loginSession, validJsonWrite } from "./auth";
import { base64url } from "./bytes";
import { ACCESS_ERRORS, CANNOT_REMOVE, NETWORKS_WORD } from "./copy";
import {
  APP_IDS,
  type AppVersion,
  isBuild,
  isDay,
  type Minimum,
  SYSTEM_IDS,
} from "./core/app-versions";
import { forgetMinimums } from "./core/oldest-build";
import { readCursor } from "./core/platform";
import { platformOperators } from "./core/platform-operators";
import { isReviewGuild } from "./core/review-scope";
import { validGrant } from "./credits/grants";
import { creditJson, creditPage } from "./credits/routes";
import { DiscordError, discordRequest } from "./discord";
import type { Env } from "./env";
import { InputError } from "./model";
import type { Remove } from "./person-removal/api";
import {
  type FilmApproval,
  type FilmCharge,
  type FilmReservation,
  isFilmApproval,
} from "./platform-film";
import { platformRatings, readRatingsCursor } from "./platform-ratings";
import { promotion, releasedBuild } from "./promotion";
import { jsonObject } from "./request-body";
import { DELETE_AFTER_MS } from "./server-deletion";
import type { Shown } from "./team/coaching/leave-out";
import { STOP_WORDS } from "./team/coaching/places/report";
import { LEAGUE_SOURCE_IDS, LEAGUE_SOURCES } from "./team/league/sources";

const PAGE =
  /^\/platform(?:\/promotion|\/apps|\/audit|\/film|\/ratings|\/accounts(?:\/\d{17,20})?|\/servers\/\d{17,20}(?:\/credits)?)?$/;
const ACCOUNT =
  /^\/api\/platform\/accounts\/(\d{17,20})(\/sign-out|\/remove)?$/;
const SEARCH_LIMIT = 100;
const SERVER =
  /^\/api\/platform\/servers\/(\d{17,20})(?:\/([a-z]+(?:[/-][a-z]+)?))?$/;
const WRITES = [
  "film",
  "credits",
  "hone",
  "suspend",
  "resume",
  "remove",
  "retry/posts",
  "retry/notices",
  "forget",
  "forget-other",
  "remove-person",
  "hold",
  "release",
];

/**
 * The signed-in operator, from the session cookie alone: an Activity token, a server
 * role and anything in the request's body, headers or query name nobody. Null for everyone else.
 */
export async function requirePlatformOperator(request: Request, env: Env) {
  const operators = platformOperators(env);
  if (!operators.size) return null;
  // An Activity token never counts, and a request without a session cookie costs no lookup.
  if (/^Bearer /.test(request.headers.get("Authorization") ?? "")) return null;
  if (
    !request.headers.get("Cookie")?.includes("__Secure-sharpen.session_token=")
  )
    return null;
  const session = await loginSession(request, env, true).catch(() => null);
  return session && !session.audience && operators.has(session.id)
    ? session
    : null;
}

const encoder = new TextEncoder();

/** Bind the exact original reservation without exposing a guessable amount hash. */
async function filmReservation(
  secret: string,
  guildId: string,
  { jobId, created, maxMicros }: FilmCharge,
): Promise<FilmReservation> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const data = JSON.stringify([guildId, jobId, created, maxMicros]);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`sharpen/platform/film-review/v1\0${data}`),
  );
  return { jobId, created, version: base64url(new Uint8Array(signature)) };
}

async function matchesApproval(
  secret: string,
  guildId: string,
  charge: FilmCharge,
  approval: FilmApproval,
) {
  if (charge.jobId !== approval.jobId || charge.created !== approval.created)
    return false;
  const { version } = await filmReservation(secret, guildId, charge);
  return constantTimeEqual(version, approval.version);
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
/** What the operator read is no longer so. */
const numbersMoved = () =>
  Response.json(
    {
      code: "stale",
      error: "These numbers changed. Check them and try again.",
    },
    { status: 409 },
  );

const APP_WRITES = new Set(["/api/platform/apps", "/api/platform/apps/newest"]);
const APP_REFUSED = {
  changed: "This changed since you opened it. Look again.",
  unknown: "No build is known for this app yet.",
  "too-new": "Choose a build no higher than the newest one.",
  "below-minimum": "A minimum is set or planned above that build.",
};

/** Each app on each system: its minimum and the newest build known to exist. */
async function appVersions(env: Env): Promise<AppVersion[]> {
  const [{ minimums, seen }, released] = await Promise.all([
    env.WORKSHOPS.getByName("member-directory").platformAppVersions(),
    Promise.all(APP_IDS.map((app) => releasedBuild(app))),
  ]);
  return APP_IDS.flatMap((app, index) =>
    SYSTEM_IDS.map((system) => {
      const row = minimums.find(
        (item) => item.app === app && item.system === system,
      );
      const last = system === "iOS" && seen.find((item) => item.app === app);
      return {
        app,
        system,
        minimum: row
          ? { build: row.build, day: row.day, held: row.held }
          : null,
        newest:
          system === "iOS"
            ? last
              ? last.build
              : null
            : (released[index] ?? null),
        seenAt: last ? last.seen_at : null,
        typed: last ? Boolean(last.typed) : false,
      };
    }),
  );
}

/** A minimum as a page sends it; undefined for anything else. */
function asMinimum(value: unknown): Minimum | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== "object") return;
  const { build, day, held } = value as Record<string, unknown>;
  return isBuild(build) &&
    (day === null || isDay(day)) &&
    (held === undefined || held === null || isBuild(held))
    ? { build, day, held }
    : undefined;
}

async function appWrite(
  env: Env,
  path: string,
  operatorId: string,
  body: Record<string, unknown> | null,
) {
  const stale = () =>
    Response.json({ error: ACCESS_ERRORS.stale }, { status: 403 });
  const app = APP_IDS.find((id) => id === body?.app);
  if (!body || !app) return stale();
  const directory = env.WORKSHOPS.getByName("member-directory");
  let result: "saved" | "changed" | "unknown" | "too-new" | "below-minimum";
  if (path === "/api/platform/apps/newest") {
    const { build, seen } = body;
    if (!isBuild(build) || (seen !== null && !isBuild(seen)))
      return refused("Enter a whole number.");
    result = await directory.platformCorrectBuild({
      operatorId,
      app,
      build,
      seen,
    });
  } else {
    const system = SYSTEM_IDS.find((id) => id === body.system);
    const to = asMinimum(body.to);
    const seen = asMinimum(body.seen);
    if (!system || seen === undefined) return stale();
    if (to === undefined) return refused("Enter a whole number.");
    result = await directory.platformSetMinimum({
      operatorId,
      app,
      system,
      to,
      seen,
      released: to && system === "Android" ? await releasedBuild(app) : null,
    });
  }
  if (result === "saved") {
    forgetMinimums();
    return json({ saved: true });
  }
  return Response.json(
    { error: APP_REFUSED[result] },
    { status: result === "changed" ? 409 : 400 },
  );
}

/**
 * `/platform` pages and `/api/platform/*`. Null leaves the request to the ordinary routes, which
 * answer a path nobody serves. Everyone who is not an operator gets exactly that answer.
 */
export async function platformRoute(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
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
      ? appDocument(env, request, "dashboard")
      : null;
  const directory = env.WORKSHOPS.getByName("member-directory");
  if (request.method === "GET") {
    if (url.pathname === "/api/platform/promotion") {
      const country = url.searchParams.get("country");
      if (country !== null && country !== "US" && country !== "CA")
        return refused("Choose a country.");
      return Response.json(country ? await promotion(country) : null, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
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
    if (url.pathname === "/api/platform/film") {
      const coordinator = env.HONE_COORDINATOR.getByName("installation");
      const machine = await coordinator.machine();
      return Response.json(
        {
          csrf: session.csrf,
          networks: await coordinator.networksNow(),
          // Never heard from: there is nothing to show or to stop.
          machine: machine.last || machine.reading ? machine : null,
        },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    if (url.pathname === "/api/platform/film/learning")
      return Response.json(
        {
          learned:
            (await env.HONE_COORDINATOR.getByName("installation").learned()) ??
            null,
        },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    if (url.pathname === "/api/platform/ratings") {
      const cursor = url.searchParams.get("after");
      const after =
        cursor === null
          ? null
          : await readRatingsCursor(env.SESSION_SECRET, cursor);
      if (cursor !== null && !after)
        return refused("Choose a page of comments.");
      return Response.json(await platformRatings(env, after), {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    if (url.pathname === "/api/platform/saved-film")
      return json(await env.HONE_SAVER.getByName("installation").month());
    if (url.pathname === "/api/platform/apps")
      return Response.json(
        { csrf: session.csrf, apps: await appVersions(env) },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    if (url.pathname === "/api/platform/audit") {
      const audit = await directory.platformAudit();
      const ids = audit.flatMap((row) =>
        row.accountId ? [row.accountId, row.operatorId] : [row.operatorId],
      );
      const names = new Map<string, string>();
      if (ids.length)
        try {
          const { results } = await env.ACCOUNTS.prepare(
            `SELECT "discordId","name" FROM "user" WHERE "kind" = 'person' AND "discordId" IN (${[...new Set(ids)].map(() => "?").join(",")})`,
          )
            .bind(...new Set(ids))
            .all<{ discordId: string; name: string }>();
          for (const row of results) names.set(row.discordId, row.name);
        } catch {
          // A name that cannot be read leaves the row without one.
        }
      return json({
        csrf: session.csrf,
        audit: audit.map((row) => ({
          ...row,
          operatorName: names.get(row.operatorId) ?? null,
          ...(row.accountId ? { name: names.get(row.accountId) ?? null } : {}),
        })),
      });
    }
    if (url.pathname === "/api/platform/accounts") {
      const q = url.searchParams.get("q") ?? "";
      if (q.trim().length > SEARCH_LIMIT)
        return refused("Search with fewer characters.");
      return json({
        csrf: session.csrf,
        accounts: await searchAccounts(env, q),
      });
    }
    const accountRead = ACCOUNT.exec(url.pathname);
    if (accountRead) {
      const account =
        accountRead[2] === undefined &&
        (await personAccount(env, accountRead[1] ?? ""));
      return account
        ? json({ csrf: session.csrf, account: publicAccount(account) })
        : notFound();
    }
    const read = target(url.pathname);
    if (
      !read ||
      ![
        "",
        "film",
        "credits",
        "people",
        "forget",
        "forget-other",
        "remove-person",
      ].includes(read.action)
    )
      return notFound();
    const server = await directory.platformServer(read.guildId);
    if (!server) return notFound();
    if (read.action === "credits") {
      if (server.removedAt !== null || isReviewGuild(server.id))
        return notFound();
      const page = creditPage(url);
      if (!page) return refused("Choose a month.");
      const teamId = url.searchParams.get("team") ?? undefined;
      const data = await env.WORKSHOPS.getByName(server.id).platformCredits({
        ...page,
        teamId,
      });
      if (!data || ((teamId || page.month) && !data.report)) return notFound();
      return creditJson({ csrf: session.csrf, ...data });
    }
    if (read.action === "people") {
      if (server.removedAt !== null || isReviewGuild(server.id))
        return notFound();
      return json({
        csrf: session.csrf,
        ...(await env.WORKSHOPS.getByName(server.id).platformPeople()),
      });
    }
    if (read.action === "remove-person") {
      // Also a paused server and one Sharpen left, while its records are there.
      if (server.deletedAt !== null || isReviewGuild(server.id))
        return notFound();
      const workshop = env.WORKSHOPS.getByName(server.id);
      const removal = url.searchParams.get("removal");
      if (removal !== null)
        return json({
          csrf: session.csrf,
          removal: await workshop.platformRemoval(removal),
        });
      const person = url.searchParams.get("person");
      if (person !== null)
        return json({
          csrf: session.csrf,
          ...(await workshop.platformRemoveLook(person)),
        });
      return json({
        csrf: session.csrf,
        people: await workshop.platformRemoveFind(
          (url.searchParams.get("find") ?? "").slice(0, 100),
          session.id,
        ),
      });
    }
    if (read.action === "forget") {
      // Also a paused server and one Sharpen left, while its records are there.
      if (server.deletedAt !== null || isReviewGuild(server.id))
        return notFound();
      const workshop = env.WORKSHOPS.getByName(server.id);
      const person = url.searchParams.get("person");
      if (person !== null)
        return json({
          csrf: session.csrf,
          person: await workshop.platformForgetLook(person),
        });
      return json({
        csrf: session.csrf,
        people: await workshop.platformFindPeople(
          (url.searchParams.get("find") ?? "").slice(0, 100),
          session.id,
        ),
      });
    }
    if (read.action === "forget-other") {
      if (server.deletedAt !== null || isReviewGuild(server.id))
        return notFound();
      return json({
        csrf: session.csrf,
        teams: await env.WORKSHOPS.getByName(server.id).platformOpposedGames(),
      });
    }
    if (read.action === "film") {
      if (server.removedAt !== null || isReviewGuild(server.id))
        return notFound();
      const workshop = env.WORKSHOPS.getByName(server.id);
      const reservations = await Promise.all(
        (await workshop.platformFilmCharges()).map((charge) =>
          filmReservation(env.SESSION_SECRET, server.id, charge),
        ),
      );
      return Response.json(
        { csrf: session.csrf, reservations },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const [live, league] = await Promise.all([
      server.deletedAt === null
        ? env.WORKSHOPS.getByName(server.id)
            .platformSummary()
            .catch(() => null)
        : null,
      leagueUse(env, server.id),
    ]);
    // A server the bot has only just left has not counted yet: 90 days from then.
    const recordsDue =
      server.removedAt !== null && server.deletedAt === null && live
        ? (live.deletionDue ?? server.removedAt + DELETE_AFTER_MS)
        : null;
    return json({ csrf: session.csrf, server, live, league, recordsDue });
  }
  if (request.method === "POST" && APP_WRITES.has(url.pathname)) {
    if (!(await validJsonWrite(request, env, session.csrf)))
      return Response.json({ error: ACCESS_ERRORS.stale }, { status: 403 });
    return appWrite(
      env,
      url.pathname,
      session.id,
      await jsonObject(request, 1024).catch(() => null),
    );
  }
  if (request.method === "POST" && url.pathname === "/api/platform/film") {
    if (!(await validJsonWrite(request, env, session.csrf)))
      return Response.json({ error: ACCESS_ERRORS.stale }, { status: 403 });
    const body = await jsonObject(request, 1024).catch(() => null);
    const word = STOP_WORDS.find((one) => one === body?.word);
    const seen = STOP_WORDS.find((one) => one === body?.seen);
    if (!word || !seen) return refused("Choose what it may read.");
    const result = await env.HONE_COORDINATOR.getByName(
      "installation",
    ).setStopWord(word, seen, session.id);
    if (result === "changed")
      return Response.json(
        { error: "This changed since you opened it." },
        { status: 409 },
      );
    console.log(
      JSON.stringify({
        event: "platform_action",
        operator: session.id,
        action: "film-word",
        word,
      }),
    );
    return json({ saved: true });
  }
  if (
    request.method === "POST" &&
    url.pathname === "/api/platform/film/networks"
  ) {
    if (!(await validJsonWrite(request, env, session.csrf)))
      return Response.json({ error: ACCESS_ERRORS.stale }, { status: 403 });
    const body = await jsonObject(request, 1024).catch(() => null);
    const words = Object.keys(NETWORKS_WORD) as (keyof typeof NETWORKS_WORD)[];
    const word = words.find((one) => one === body?.word);
    const seen = words.find((one) => one === body?.seen);
    if (!word || !seen) return refused("Choose which networks it takes.");
    const result = await env.HONE_COORDINATOR.getByName(
      "installation",
    ).setNetworksWord(word, seen, session.id);
    if (result === "changed")
      return Response.json(
        { error: "This changed since you opened it." },
        { status: 409 },
      );
    console.log(
      JSON.stringify({
        event: "platform_action",
        operator: session.id,
        action: "networks-word",
        word,
      }),
    );
    return json({ saved: true });
  }
  if (request.method === "POST" && url.pathname === "/api/platform/gone") {
    if (!(await validJsonWrite(request, env, session.csrf)))
      return Response.json({ error: ACCESS_ERRORS.stale }, { status: 403 });
    const body = await jsonObject(request, 1024).catch(() => null);
    return (await directory.platformGone(Number(body?.gen), session.id))
      ? json({ ok: true })
      : refused(APP_REFUSED.changed);
  }
  const accountWrite = ACCOUNT.exec(url.pathname);
  if (request.method === "POST" && accountWrite?.[2] === "/remove") {
    if (!(await validJsonWrite(request, env, session.csrf)))
      return Response.json({ error: ACCESS_ERRORS.stale }, { status: 403 });
    const body = await jsonObject(request, 1024).catch(() => null);
    if (
      !body ||
      Object.keys(body).some(
        (key) => key !== "method" && key !== "requestId",
      ) ||
      typeof body.method !== "string" ||
      (body.requestId !== undefined &&
        (typeof body.requestId !== "string" || body.requestId.length > 64))
    )
      return Response.json({ error: ACCESS_ERRORS.stale }, { status: 403 });
    const method = ACCOUNT_METHODS.find(({ id }) => id === body.method)?.id;
    if (!method) return refused(CANNOT_REMOVE);
    const account = await personAccount(env, accountWrite[1] ?? "", "other");
    if (!account) return notFound();
    // Nothing to take off, so nothing to record: a retry answers as before.
    if (!account.methods.some(({ id }) => id === method))
      return json({ removed: true });
    if (method === "discord" || account.methods.length <= 1)
      return refused(CANNOT_REMOVE);
    // The audit row comes first: a removal that cannot be recorded does not happen.
    try {
      await directory.recordPlatformAction({
        operatorId: session.id,
        action: "remove-method",
        guildId: account.discordId,
        requestId: body.requestId,
      });
    } catch {
      return accessUnavailable("session");
    }
    console.log(
      JSON.stringify({
        event: "platform_action",
        operator: session.id,
        action: "remove-method",
        target: account.discordId,
        method,
      }),
    );
    const result = await removeMethod(
      env,
      ctx,
      { accountId: account.accountId },
      method,
      { accountId: session.accountId, guildId: null },
    );
    return "error" in result && result.error !== "absent"
      ? refused(CANNOT_REMOVE)
      : json({ removed: true });
  }
  if (request.method === "POST" && accountWrite?.[2]) {
    if (!(await validJsonWrite(request, env, session.csrf)))
      return Response.json({ error: ACCESS_ERRORS.stale }, { status: 403 });
    const body = await jsonObject(request, 1024).catch(() => null);
    const keys = body ? Object.keys(body) : [];
    if (
      !body ||
      keys.some((key) => key !== "requestId") ||
      (body.requestId !== undefined &&
        (typeof body.requestId !== "string" || body.requestId.length > 64))
    )
      return Response.json({ error: ACCESS_ERRORS.stale }, { status: 403 });
    const account = await personAccount(env, accountWrite[1] ?? "");
    if (!account) return notFound();
    // The audit row comes first: a sign-out that cannot be recorded does not happen.
    try {
      await directory.recordPlatformAction({
        operatorId: session.id,
        action: "sign-out-everywhere",
        guildId: account.discordId,
      });
    } catch {
      return accessUnavailable("session");
    }
    console.log(
      JSON.stringify({
        event: "platform_action",
        operator: session.id,
        action: "sign-out-everywhere",
        target: account.discordId,
      }),
    );
    await signOutEverywhere(
      env,
      { accountId: account.accountId },
      { accountId: session.accountId, guildId: null },
    );
    return json({ signedOut: true });
  }
  const write = target(url.pathname);
  if (request.method !== "POST" || !write || !WRITES.includes(write.action))
    return notFound();
  if (!(await validJsonWrite(request, env, session.csrf)))
    return Response.json({ error: ACCESS_ERRORS.stale }, { status: 403 });
  const { guildId, action } = write;
  const found = await directory.platformServer(guildId);
  // Nothing is left of a deleted server to act on, and asking its object would make a new one.
  // A hold alone is answered: the operator is told that it came too late.
  if (!found || (found.deletedAt !== null && action !== "hold"))
    return notFound();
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
  const body = await jsonObject(request, 8192).catch(() => null);
  if (action === "credits") {
    if (found.removedAt !== null || isReviewGuild(guildId)) return notFound();
    if (!validGrant(body))
      return refused(
        "Choose a recipient and a positive whole number of credits.",
      );
    const status = await workshop.platformGrant(body, session.id);
    if (status === "unavailable")
      return creditJson({ error: "Choose a current team or player." }, 409);
    if (status === "invalid" || status === "conflict")
      return creditJson(
        { error: "Review the credit grant and try again." },
        409,
      );
    return creditJson({ status });
  }
  if (action === "film") {
    if (found.removedAt !== null || isReviewGuild(guildId)) return notFound();
    if (!isFilmApproval(body))
      return Response.json(
        {
          code: "confirmation",
          error: "Check the provider records and confirm the reservation.",
        },
        { status: 400 },
      );
    const [charge] = await workshop.platformFilmCharges(body.jobId);
    const result =
      charge &&
      (await matchesApproval(env.SESSION_SECRET, guildId, charge, body))
        ? await workshop.platformReconcileFilm(
            { ...charge, confirmed: true },
            session.id,
          )
        : { status: "stale" };
    return result.status === "stale"
      ? Response.json(
          {
            code: "stale",
            error: "This reservation changed. Review it again.",
          },
          { status: 409 },
        )
      : json(result);
  }
  if (action === "hone") {
    if (found.removedAt !== null) return notFound();
    if (typeof body?.enabled !== "boolean") return refused("Choose on or off.");
    return json(await workshop.platformHone(body.enabled, session.id));
  }
  // Keep a departed server's records, with a reason, or let go of them again.
  if (action === "hold" || action === "release") {
    const reason =
      action === "hold" && typeof body?.reason === "string"
        ? body.reason.trim()
        : null;
    if (action === "hold") {
      if (found.removedAt === null) return notFound();
      if (!reason || reason.length > 500)
        return refused("Give a reason of at most 500 characters.");
    }
    const changed = await directory.platformHoldDeletion({
      guildId,
      operatorId: session.id,
      reason,
    });
    if (!changed)
      return refused(
        action === "hold"
          ? "Too late to hold. Records are already being deleted."
          : APP_REFUSED.changed,
      );
    console.log(
      JSON.stringify({
        event: "platform_action",
        operator: session.id,
        action: `deletion-${action}`,
        guild: guildId,
      }),
    );
    return json({ ok: true });
  }
  if (action === "remove-person") {
    if (isReviewGuild(guildId)) return notFound();
    if (
      typeof body?.personId !== "string" ||
      typeof body.name !== "string" ||
      !Array.isArray(body.counts)
    )
      return refused("Choose a player.");
    const result = await workshop.platformRemovePerson(
      {
        personId: body.personId,
        name: body.name,
        counts: body.counts as Remove["counts"],
        league: body.league === true,
        film: body.film === true,
      },
      session.id,
    );
    if (!("refused" in result)) return json(result);
    return result.refused === "name"
      ? refused("Type their name.")
      : numbersMoved();
  }
  if (action === "forget") {
    if (isReviewGuild(guildId)) return notFound();
    if (
      typeof body?.personId !== "string" ||
      typeof body.name !== "string" ||
      !Array.isArray(body.counts)
    )
      return refused("Choose a player.");
    const result = await workshop.platformForget(body.personId, session.id, {
      name: body.name,
      counts: body.counts as Shown["counts"],
    });
    if (result.refused === "name") return refused("Type their name.");
    if (result.refused === "changed") return numbersMoved();
    return json(result);
  }
  if (action === "forget-other") {
    if (isReviewGuild(guildId)) return notFound();
    const number = body?.number;
    if (
      typeof body?.teamId !== "string" ||
      typeof body.game !== "string" ||
      typeof number !== "number"
    )
      return refused("Choose a game and a number.");
    if (body.typed !== String(number)) return refused("Type the number.");
    const result = await workshop.platformForgetOther(
      body.teamId,
      body.game,
      number,
      session.id,
    );
    return json(result);
  }
  // A pause and a remove need the server's name, as the dialog asks for it.
  const typed = body?.name;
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
