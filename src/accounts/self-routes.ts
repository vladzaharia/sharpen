import {
  apiSession,
  loginSession,
  secretMatches,
  validJsonWrite,
  validOrigin,
} from "../auth";
import {
  ACCESS_ERRORS,
  ADD,
  ADD_ELSEWHERE,
  addContinue,
  BACK_TO_ACCOUNT,
  CANNOT_REMOVE,
  CHANGE_NEEDS_DISCORD,
  CODE_EXPIRED,
  CODE_TRIES,
  CODE_WRONG,
  EMAIL_ALREADY,
  EMAIL_INVALID,
  EMAIL_LIMITED,
  EMAIL_TAKEN,
  LINK_EXPIRED,
  PROVIDER_ALREADY,
  SIGN_IN_AGAIN,
} from "../copy";
import { nativeClient } from "../core/native-client.ts";
import type { Env } from "../env";
import { publicUrl } from "../hosts";
import { nativeAppAt } from "../native-apps";
import { bodyText, jsonObject } from "../request-body";
import { addressLine, barePage, shell } from "../web-routes";
import { hasEmail, type MethodRow, methodRows } from "./directory";
import {
  askToAdd,
  normalEmail,
  peekLink,
  plainCode,
  takeCode,
  takeLink,
} from "./email";
import { recordEvent } from "./events";
import { OAUTH_PLACEHOLDER_SUFFIX } from "./lifetimes";
import { issueLinkTicket } from "./link-ticket.ts";
import { ACCOUNT_METHODS, EMAIL_METHOD, readyOAuthMethods } from "./methods";
import { breakLines, type Stage } from "./pages.ts";
import { removeMethod } from "./remove";
import { CONFIRMED_ACCOUNT, purgeUnconfirmed } from "./unconfirmed.ts";

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const BODY_LIMIT = 4096;
const FORM_LIMIT = 8192;
/** Where the address came to be added from: the account beside Home. */
const ACCOUNT_SIDE = "/apps?from=app&side=account";

const CODE_ERRORS = {
  wrong: CODE_WRONG,
  tries: CODE_TRIES,
  expired: CODE_EXPIRED,
} as const;

const refuse = (error: string, status: number) =>
  Response.json(
    { error },
    { status, headers: { "Cache-Control": "no-store" } },
  );

/** The values of an exact set of keys, plus an optional `requestId` of at most 64 characters; null for any other shape. */
async function exactBody(
  request: Request,
  keys: readonly string[],
): Promise<Record<string, unknown> | null> {
  try {
    const body = await jsonObject(request, BODY_LIMIT);
    if (
      Object.keys(body).some(
        (key) => key !== "requestId" && !keys.includes(key),
      ) ||
      keys.some((key) => !(key in body)) ||
      (body.requestId !== undefined &&
        (typeof body.requestId !== "string" || body.requestId.length > 64))
    )
      return null;
    return body;
  } catch {
    return null;
  }
}

interface Held {
  name: string;
  email: string;
  emailVerified: number;
}

async function accountOf(env: Env, accountId: string) {
  await purgeUnconfirmed(env, accountId);
  const [user, accounts] = await env.ACCOUNTS.batch([
    env.ACCOUNTS.prepare(
      `SELECT "name","email","emailVerified" FROM "user" WHERE "id" = ?`,
    ).bind(accountId),
    env.ACCOUNTS.prepare(
      `SELECT "providerId","accountId" FROM "account" WHERE "userId" = ? AND ${CONFIRMED_ACCOUNT}`,
    ).bind(accountId),
  ]);
  const held = user?.results[0] as Held | undefined;
  return held
    ? {
        user: held,
        accounts: (accounts?.results ?? []) as {
          providerId: string;
          accountId: string;
        }[],
      }
    : null;
}

/** Puts a verified address on an account that has only its placeholder. One batch: the event and the update stand or fall together, and an address another account holds rolls both back. */
export async function addEmail(
  env: Env,
  accountId: string,
  address: string,
): Promise<"added" | "already" | "taken"> {
  const placeholder = `"kind" = 'person' AND "email" LIKE '%${OAUTH_PLACEHOLDER_SUFFIX}'`;
  try {
    const [, updated] = await env.ACCOUNTS.batch([
      recordEvent(
        env,
        {
          accountId,
          actorAccountId: accountId,
          kind: "method-added",
          guildId: null,
          method: "email",
        },
        {
          sql: `EXISTS (SELECT 1 FROM "user" WHERE "id" = ?8 AND ${placeholder})`,
          binds: [accountId],
        },
      ),
      env.ACCOUNTS.prepare(
        `UPDATE "user" SET "email" = ?2, "emailVerified" = 1, "updatedAt" = ?3 WHERE "id" = ?1 AND ${placeholder}`,
      ).bind(accountId, address, new Date().toISOString()),
    ]);
    return updated?.meta.changes === 1 ? "added" : "already";
  } catch (error) {
    if (/UNIQUE/i.test(error instanceof Error ? error.message : String(error)))
      return "taken";
    throw error;
  }
}

export type OwnMethod = MethodRow & { action: "add" | "remove" | null };
/** The sign-in methods of one account, those it could still add among them; null when there is no such account. */
export async function ownMethods(
  env: Env,
  accountId: string,
): Promise<OwnMethod[] | null> {
  const held = await accountOf(env, accountId);
  if (!held) return null;
  const rows = methodRows(held.user, held.accounts, "self").filter((row) =>
    ACCOUNT_METHODS.find((m) => m.id === row.id)?.ready(env),
  );
  const listed: OwnMethod[] = rows.map((row) => ({
    ...row,
    action: row.removable ? "remove" : null,
  }));
  // A ready provider the person has not linked yet is offered to add.
  for (const method of readyOAuthMethods(env))
    if (!listed.some((row) => row.id === method.id))
      listed.push({
        id: method.id,
        label: method.label,
        removable: method.removable,
        action: "add",
      });
  if (EMAIL_METHOD.ready(env) && !hasEmail(held.user))
    listed.push({
      id: EMAIL_METHOD.id,
      label: EMAIL_METHOD.label,
      removable: EMAIL_METHOD.removable,
      action: "add",
    });
  const order = (id: string) => ACCOUNT_METHODS.findIndex((m) => m.id === id);
  return listed.sort((a, b) => order(a.id) - order(b.id));
}

const PATHS = [
  "/api/account/methods",
  "/api/account/email",
  "/api/account/email/verify",
  "/api/account/methods/remove",
  "/api/account/link-ticket",
] as const;

/** A person's own sign-in methods: read them, add an email by code, remove one. Only a session that started with Discord changes them. */
export async function selfAccountRoute(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (
    url.pathname !== "/api/account" &&
    !url.pathname.startsWith("/api/account/")
  )
    return null;
  const path = PATHS.find((candidate) => candidate === url.pathname);
  const write = path !== undefined && path !== "/api/account/methods";
  if (!path || request.method !== (write ? "POST" : "GET"))
    return refuse("Not found.", 404);
  if (request.headers.has("Authorization"))
    return refuse("Sign in with Discord.", 401);
  const session = await apiSession(request, env);
  if (session instanceof Response) return session;
  if (session.audience === "activity" || (write && session.audience))
    return refuse("Sign in with Discord.", 401);
  if (!write) {
    if (session.audience)
      return Response.json(
        { csrf: session.csrf, methods: [], canChange: false },
        { headers: { "Cache-Control": "no-store" } },
      );
    const listed = await ownMethods(env, session.accountId);
    if (!listed) return refuse("Sign in with Discord.", 401);
    return Response.json(
      {
        csrf: session.csrf,
        methods: listed,
        canChange: session.method === "discord",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!(await validJsonWrite(request, env, session.csrf)))
    return refuse(ACCESS_ERRORS.stale, 403);
  if (session.method !== "discord") return refuse(CHANGE_NEEDS_DISCORD, 403);
  const accountId = session.accountId;

  if (path === "/api/account/email") {
    const body = await exactBody(request, ["address"]);
    if (!body) return refuse(ACCESS_ERRORS.stale, 400);
    const address = normalEmail(body.address);
    if (!address) return refuse(EMAIL_INVALID, 400);
    const held = await accountOf(env, accountId);
    if (!held) return refuse("Sign in with Discord.", 401);
    if (hasEmail(held.user)) return refuse(EMAIL_ALREADY, 400);
    const asked = await askToAdd(env, ctx, {
      address,
      ip: request.headers.get("CF-Connecting-IP") ?? "unknown",
      accountId,
      origin: url.origin,
    });
    if ("limited" in asked)
      return Response.json(
        { error: EMAIL_LIMITED },
        { status: 429, headers: { "Retry-After": "60" } },
      );
    return Response.json({ request: asked.id });
  }

  if (path === "/api/account/email/verify") {
    const body = await exactBody(request, ["request", "code"]);
    if (
      !body ||
      typeof body.request !== "string" ||
      body.request.length > 64 ||
      typeof body.code !== "string" ||
      body.code.length > 20
    )
      return refuse(ACCESS_ERRORS.stale, 400);
    const taken = await takeCode(env, {
      id: body.request,
      code: plainCode(body.code),
      bound: { accountId },
    });
    if ("error" in taken) return refuse(CODE_ERRORS[taken.error], 400);
    if (!taken.request.address) return refuse(CODE_EXPIRED, 400);
    const added = await addEmail(env, accountId, taken.request.address);
    if (added === "taken") return refuse(EMAIL_TAKEN, 409);
    if (added === "already") return refuse(EMAIL_ALREADY, 400);
    return Response.json({ added: true });
  }

  if (path === "/api/account/link-ticket") {
    const body = await exactBody(request, ["method"]);
    const provider = body?.method;
    if (provider !== "apple" && provider !== "google")
      return refuse(ACCESS_ERRORS.stale, 400);
    if (!readyOAuthMethods(env).some((m) => m.id === provider))
      return refuse("Not found.", 404);
    // The ticket is for an installed app's sheet, so only that app's own web view, on its own host, asks for one.
    const app = nativeAppAt(url.hostname);
    const agent = nativeClient(request.headers.get("User-Agent") ?? "");
    if (!app || agent?.product.toLowerCase() !== app)
      return refuse("Not found.", 404);
    const held = await accountOf(env, accountId);
    if (!held) return refuse("Sign in with Discord.", 401);
    if (held.accounts.some((a) => a.providerId === provider))
      return refuse(PROVIDER_ALREADY, 400);
    const ticket = await issueLinkTicket(env, {
      accountId,
      key: session.key,
      app,
      method: provider,
    });
    return Response.json(
      { ticket },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const body = await exactBody(request, ["method"]);
  const method = ACCOUNT_METHODS.find((m) => m.id === body?.method);
  if (!body || !method) return refuse(ACCESS_ERRORS.stale, 400);
  const removed = await removeMethod(env, ctx, { accountId }, method.id, {
    accountId,
    guildId: null,
  });
  // A retry that finds the method gone answers as the first call did.
  if ("error" in removed && removed.error !== "absent")
    return refuse(CANNOT_REMOVE, 400);
  return Response.json({ removed: true });
}

const PAGE_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
} as const;

/** A link page: no cache, no referrer, nothing external. */
function page(
  origin: string,
  title: string,
  stage: Pick<Stage, "lines" | "emblem" | "below">,
  actions: string,
  status = 200,
): Response {
  const response = shell({
    title: escapeHtml(title),
    actions,
    status,
    origin,
    brand: "auth",
    stage: { step: "say", ...stage },
    // The theme is saved at sign-in; these addresses take no theme.
    ...(status === 200 && { themeAction: publicUrl("/signin", origin) }),
  });
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(PAGE_HEADERS))
    headers.set(name, value);
  return new Response(response.body, { status, headers });
}

const expired = (origin: string) =>
  page(
    origin,
    LINK_EXPIRED,
    { lines: ["This link", "has expired"], emblem: "clock" },
    button(publicUrl("/signin", origin), SIGN_IN_AGAIN),
    400,
  );
const elsewhere = (origin: string) =>
  page(
    origin,
    ADD_ELSEWHERE,
    {
      lines: ["Enter the code", "where you added", "this email"],
      emblem: { sign: "mail" },
    },
    button(publicUrl(ACCOUNT_SIDE, origin), BACK_TO_ACCOUNT),
  );
const said = (text: string) => ({
  lines: breakLines(text.replace(/\.$/, "")),
  emblem: { sign: "mail" } as const,
});

const button = (href: string, label: string) =>
  `<a class="button button--primary" href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;

/** The mailed add link: opening it spends nothing; its button, pressed in the Discord-started session that asked, adds the address. */
export async function addEmailLink(
  request: Request,
  env: Env,
): Promise<Response> {
  const url = new URL(request.url);
  const session = await loginSession(request, env, true).catch(() => null);
  const mine = Boolean(
    session && !session.audience && session.method === "discord",
  );
  const account = publicUrl(ACCOUNT_SIDE, url.origin);
  if (request.method === "GET") {
    const found = await peekLink(env, url.searchParams.get("token") ?? "");
    if (found?.purpose !== "add" || !found.address) return expired(url.origin);
    if (!session || !mine || session.accountId !== found.accountId)
      return elsewhere(url.origin);
    const token = escapeHtml(url.searchParams.get("token") ?? "");
    return page(
      url.origin,
      addContinue(found.address),
      {
        lines: ["Add this email?"],
        emblem: { sign: "mail" },
        below: addressLine(found.address),
      },
      `<form method="post" action="${escapeHtml(url.pathname)}"><input type="hidden" name="token" value="${token}"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><button class="button button--primary" type="submit">${escapeHtml(ADD)}</button></form>`,
    );
  }
  if (request.method !== "POST")
    return new Response("Not found", { status: 404 });
  const invalid = () => barePage("session", 403, url.origin);
  if (
    !validOrigin(request, env) ||
    request.headers
      .get("Content-Type")
      ?.split(";", 1)[0]
      ?.trim()
      .toLowerCase() !== "application/x-www-form-urlencoded"
  )
    return invalid();
  let form: FormData;
  try {
    form = await new Response(await bodyText(request, FORM_LIMIT), {
      headers: request.headers,
    }).formData();
  } catch {
    return invalid();
  }
  const token = form.get("token");
  const csrf = form.get("csrf");
  if (
    !session ||
    typeof token !== "string" ||
    typeof csrf !== "string" ||
    !(await secretMatches(csrf, session.csrf))
  )
    return invalid();
  if (!mine) return elsewhere(url.origin);
  const taken = await takeLink(env, {
    token,
    bound: { accountId: session.accountId },
  });
  if (!taken?.address) {
    // A link another account asked for is not expired; it is not this one's.
    const other = await peekLink(env, token);
    return other ? elsewhere(url.origin) : expired(url.origin);
  }
  const added = await addEmail(env, session.accountId, taken.address);
  if (added === "added")
    // The account page lists the address that was just added.
    return new Response(null, {
      status: 303,
      headers: { ...PAGE_HEADERS, Location: publicUrl("/signin", url.origin) },
    });
  return page(
    url.origin,
    added === "taken" ? EMAIL_TAKEN : EMAIL_ALREADY,
    said(added === "taken" ? EMAIL_TAKEN : EMAIL_ALREADY),
    button(account, BACK_TO_ACCOUNT),
    added === "taken" ? 409 : 400,
  );
}
