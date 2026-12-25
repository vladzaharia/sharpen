import {
  accessPage,
  browserNavigation,
  checkedReturn,
  HANDOFF_PATH,
  handoffApproval,
  loginSession,
  postedForm,
  readCookie,
  revokeSession,
  secretMatches,
  signCookie,
  uniqueCookie,
  validOrigin,
} from "../auth";
import {
  EMAIL_ALREADY,
  EMAIL_TAKEN,
  PROVIDER_ALREADY,
  PROVIDER_TAKEN,
} from "../copy";
import { readAppearance } from "../core/theme";
import type { Env } from "../env";
import { originOf } from "../hosts";
import { bodyText } from "../request-body";
import {
  barePage,
  emailLinkPage,
  linkConfirmPage,
  linkNoticePage,
  linkProviderPage,
} from "../web-routes";
import { fromBrowser, peekLink, peekRequest, takeRequest } from "./email";
import { nonceOf } from "./email-routes";
import { accounts } from "./index.ts";
import { APPLE_METHOD, GOOGLE_METHOD, readyMethods } from "./methods.ts";
import { leavesHost } from "./moving";
import { finishPath, nativePending, pendingCookie } from "./native";
import { accountOrigins } from "./options";
import { addEmail } from "./self-routes";
import {
  channelHeaders,
  issueSession,
  requestWith,
  takeSessionCookies,
} from "./session";
import { madeBySheet, purgeUnconfirmed } from "./unconfirmed.ts";

export const LINK_COOKIE = "__Host-sharpen_link";
/** An email attach names its request; an Apple or Google attach holds no identity at all, only that this browser asked. */
export interface PendingLink {
  method: "email" | "apple" | "google";
  request?: string;
  next: string;
  expires: number;
}
export const LINK_CLEAR = `${LINK_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;

const FORM = "application/x-www-form-urlencoded";
const LINK_SECONDS = 600;
/** Where the library's link callback ends, on the auth host. */
export const LINKED_PATH = "/auth/linked";

/** The attach this browser started and has not ended, or null for a missing, forged or expired cookie. */
export async function readLink(
  request: Request,
  env: Env,
): Promise<PendingLink | null> {
  const link = await readCookie<PendingLink>(
    uniqueCookie(request, LINK_COOKIE),
    env.SESSION_SECRET,
  );
  if (!link) return null;
  if (link.method === "email")
    return typeof link.request === "string" ? link : null;
  return link.method === "apple" || link.method === "google" ? link : null;
}

const noStore = (response: Response) => {
  response.headers.set("Cache-Control", "no-store");
  return response;
};
const expired = (request: Request, clear = false) => {
  const url = new URL(request.url);
  const response = noStore(
    emailLinkPage(
      { kind: "sign-in-again" },
      url.origin,
      readAppearance(request),
    ),
  );
  if (clear) response.headers.append("Set-Cookie", LINK_CLEAR);
  return response;
};

/** The fields of a same-origin form post, or null. */
async function formOf(request: Request, env: Env, size: number) {
  const url = new URL(request.url);
  if (
    !validOrigin(request, env) ||
    request.headers.get("Origin") !== url.origin ||
    request.headers.get("Content-Type")?.split(";")[0]?.trim() !== FORM
  )
    return null;
  try {
    const params = new URLSearchParams(await bodyText(request, 512));
    return params.size === size ? params : null;
  } catch {
    return null;
  }
}

/** The unknown-email page's one action: remember which request, then go to Discord. Only the browser that asked can start it. */
export async function attachRoute(
  request: Request,
  env: Env,
): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const params = await formOf(request, env, 1);
  const token = params?.get("token");
  if (!token) return new Response(null, { status: 403 });
  const asked = await peekLink(env, token);
  const browser = nonceOf(request);
  if (
    asked?.purpose !== "not-linked" ||
    asked.native ||
    !browser ||
    !(await fromBrowser(asked, browser))
  )
    return expired(request);
  const next = checkedReturn(asked.next) ?? "/go";
  const pending: PendingLink = {
    method: "email",
    request: asked.id,
    next,
    expires: asked.expiresAt,
  };
  const seconds = Math.max(
    1,
    Math.min(600, Math.floor((asked.expiresAt - Date.now()) / 1000)),
  );
  return leavesHost(
    new Response(null, {
      status: 303,
      headers: {
        Location: `/auth/discord?interactive=1&next=${encodeURIComponent(next)}`,
        "Cache-Control": "no-store",
        "Set-Cookie": `${LINK_COOKIE}=${await signCookie(pending, env.SESSION_SECRET)}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`,
      },
    }),
  );
}

/** After the attach, however it ends: back on its way, as a Discord sign-in would go. */
async function onward(
  env: Env,
  session: { key: string },
  next: string,
  extra: string[] = [],
  sheet?: string,
) {
  const headers = new Headers({
    Location: sheet ? finishPath(sheet) : HANDOFF_PATH,
    "Cache-Control": "no-store",
  });
  headers.append("Set-Cookie", LINK_CLEAR);
  for (const value of extra) headers.append("Set-Cookie", value);
  // An app's sheet ends at its own finish, with no hand-off approval.
  if (!sheet)
    headers.append(
      "Set-Cookie",
      await handoffApproval(env, session, next, false),
    );
  return leavesHost(new Response(null, { status: 303, headers }));
}

/** The cookie that remembers this browser asked to attach an Apple or Google sign-in, for ten minutes. It names the provider and where to go next, nothing else. */
export async function providerLinkCookie(
  env: Env,
  method: "apple" | "google",
  next: string,
) {
  const pending: PendingLink = {
    method,
    next,
    expires: Date.now() + LINK_SECONDS * 1000,
  };
  return `${LINK_COOKIE}=${await signCookie(pending, env.SESSION_SECRET)}; Path=/; Max-Age=${LINK_SECONDS}; Secure; HttpOnly; SameSite=Lax`;
}

/** Sends a Discord-started session on to Apple or Google to link that identity to its own account. Used after the unknown sign-in's Link and by My Profile. */
export async function startProviderLink(
  request: Request,
  env: Env,
  method: "apple" | "google",
  next: string,
  sheet?: string,
): Promise<Response> {
  if (!readyMethods(env).some((m) => m.id === method)) return expired(request);
  const auth = originOf(new URL(request.url).origin, "auth");
  // An app's sheet ends where it can finish the app's sign-in.
  const end = sheet
    ? `${LINKED_PATH}?sheet=${encodeURIComponent(sheet)}`
    : LINKED_PATH;
  const started = await accounts(env, auth)
    .api.linkSocialAccount({
      body: {
        provider: method,
        callbackURL: end,
        errorCallbackURL: end,
        disableRedirect: true,
        // Read by the account hooks: the row this link makes waits for the app's confirmation.
        ...(sheet ? { additionalData: { sheet } } : {}),
      },
      headers: channelHeaders(request) ?? new Headers(),
      asResponse: true,
    })
    .catch(() => null);
  const target = started?.ok
    ? ((await started.json().catch(() => null)) as { url?: unknown } | null)
        ?.url
    : null;
  if (!started || typeof target !== "string")
    return accessPage(request, env, "setup", 502, next);
  const response = new Response(null, {
    status: 303,
    headers: { Location: target, "Cache-Control": "no-store" },
  });
  for (const value of started.headers.getSetCookie())
    response.headers.append("Set-Cookie", value);
  response.headers.append(
    "Set-Cookie",
    await providerLinkCookie(env, method, next),
  );
  return response;
}

/** Whether the account has a row for this provider, one still waiting for an app's confirmation included, so a second link cannot start beside it. A waiting row past its time is deleted first. */
const heldProvider = async (env: Env, accountId: string, method: string) => {
  await purgeUnconfirmed(env, accountId);
  return env.ACCOUNTS.prepare(
    `SELECT 1 AS held FROM "account" WHERE "userId" = ? AND "providerId" = ?`,
  )
    .bind(accountId, method)
    .first();
};

/** The sheet an app opened with a spent link ticket reaches here once. It starts a link-only session for the ticket's account and sends it to the provider; nothing else in the sheet can name another account. */
async function sheetLink(
  request: Request,
  env: Env,
  method: "apple" | "google",
): Promise<Response> {
  const url = new URL(request.url);
  if (!browserNavigation(request))
    return noStore(new Response(null, { status: 400 }));
  const pending = await nativePending(request, env);
  const next = checkedReturn(url.searchParams.get("next"));
  if (
    !pending?.link ||
    pending.link.method !== method ||
    pending.link.session ||
    pending.linked ||
    pending.expires <= Date.now() ||
    !next ||
    pending.next !== next ||
    url.searchParams.size !== 2
  )
    return expired(request);
  if (!readyMethods(env).some((m) => m.id === method))
    return new Response(null, { status: 404 });
  if (await heldProvider(env, pending.link.accountId, method))
    return noStore(
      linkNoticePage(
        PROVIDER_ALREADY,
        next,
        url.origin,
        400,
        readAppearance(request),
        { method, close: `${finishPath(pending.attempt)}&error=failed` },
      ),
    );
  const issued = await issueSession(
    env,
    url.origin,
    pending.link.accountId,
    "link",
    "discord",
  ).catch(() => null);
  if (!issued) return expired(request);
  // Only the new session goes to the library, never one the browser already held.
  const response = await startProviderLink(
    requestWith(request, issued.signed),
    env,
    method,
    next,
    pending.attempt,
  );
  // The link session travels in the pending sign-in, so the browser keeps its own.
  takeSessionCookies(response.headers);
  // The sheet's one link session, started once; it approves nothing, only the link's own end does.
  response.headers.append(
    "Set-Cookie",
    await pendingCookie(
      {
        ...pending,
        link: { ...pending.link, session: issued.signed },
      },
      env,
    ),
  );
  return response;
}

/** A form that is refused is a page somebody reads; anything else gets the status alone. */
const refused = (request: Request, status: 401 | 403) =>
  postedForm(request)
    ? barePage(
        status === 401 ? "session" : "stale",
        status,
        new URL(request.url).origin,
        undefined,
        readAppearance(request),
      )
    : new Response(null, { status });

/** My Profile's Link on the web: a form post from any of the site's hosts, in the Discord-started session that owns the token. Nothing but the session's own account is ever sent to the provider. */
export async function linkStartRoute(
  request: Request,
  env: Env,
  method: "apple" | "google",
): Promise<Response> {
  if (request.method === "GET") return sheetLink(request, env, method);
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const url = new URL(request.url);
  const site = request.headers.get("Sec-Fetch-Site");
  if (
    !accountOrigins(url.origin).includes(request.headers.get("Origin") ?? "") ||
    (site && site !== "same-origin" && site !== "same-site") ||
    request.headers.get("Content-Type")?.split(";")[0]?.trim() !== FORM
  )
    return refused(request, 403);
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(await bodyText(request, 1024));
  } catch {
    return refused(request, 403);
  }
  const session = await loginSession(request, env, true).catch(() => null);
  if (!session || session.audience) return refused(request, 401);
  const csrf = params.get("csrf");
  if (
    !csrf ||
    !(await secretMatches(csrf, session.csrf)) ||
    session.method !== "discord"
  )
    return refused(request, 403);
  if (!readyMethods(env).some((m) => m.id === method))
    return new Response(null, { status: 404 });
  const next = checkedReturn(params.get("next")) ?? "/go";
  if (await heldProvider(env, session.accountId, method))
    return noStore(
      linkNoticePage(
        PROVIDER_ALREADY,
        next,
        url.origin,
        400,
        readAppearance(request),
        { method },
      ),
    );
  return startProviderLink(request, env, method, next);
}

/** The confirmation after Discord: Link attaches the address or sends the person to Apple or Google, only for the Discord-started session in the browser that asked. */
export async function linkRoute(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.searchParams.has("sheet")) return expired(request);
  if (request.method !== "GET" && request.method !== "POST")
    return new Response(null, { status: 405 });
  const post = request.method === "POST";
  const params = post ? await formOf(request, env, 2) : null;
  const session = await loginSession(request, env, true).catch(() => null);
  if (post) {
    const csrf = params?.get("csrf");
    if (
      !session ||
      !csrf ||
      !(await secretMatches(csrf, session.csrf)) ||
      !["link", "cancel"].includes(params?.get("choice") ?? "")
    )
      return refused(request, 403);
  } else if (!browserNavigation(request))
    return noStore(new Response(null, { status: 400 }));
  const link = await readLink(request, env);
  if (!session || session.audience || session.method !== "discord" || !link)
    return expired(request);
  const next = checkedReturn(link.next) ?? "/go";
  const appearance = readAppearance(request);
  if (link.method !== "email") {
    if (!post)
      return noStore(
        linkProviderPage(
          link.method === "apple" ? APPLE_METHOD.label : GOOGLE_METHOD.label,
          session.name,
          session.csrf,
          next,
          url.origin,
          appearance,
        ),
      );
    if (params?.get("choice") === "cancel") return onward(env, session, next);
    return startProviderLink(request, env, link.method, next);
  }
  const browser = nonceOf(request);
  const asked =
    link.request && browser
      ? await peekRequest(env, { id: link.request, browser })
      : null;
  if (!asked?.address) return expired(request);
  if (!post)
    return noStore(
      linkConfirmPage(
        asked.address,
        session.name,
        session.csrf,
        next,
        url.origin,
        appearance,
      ),
    );
  if (params?.get("choice") === "cancel") return onward(env, session, next);
  const taken = await takeRequest(env, {
    id: asked.id,
    browser: browser ?? "",
    purpose: "not-linked",
  });
  if (!taken?.address) return expired(request, true);
  const added = await addEmail(env, session.accountId, taken.address);
  if (added === "added") return onward(env, session, next);
  const response = noStore(
    linkNoticePage(
      added === "taken" ? EMAIL_TAKEN : EMAIL_ALREADY,
      next,
      url.origin,
      added === "taken" ? 409 : 400,
      appearance,
    ),
  );
  response.headers.append("Set-Cookie", LINK_CLEAR);
  return response;
}

/** Where the library's link callback ends, whether it linked or not. The pending cookie is spent either way. */
export async function linkedRoute(
  request: Request,
  env: Env,
): Promise<Response> {
  if (request.method !== "GET" || !browserNavigation(request))
    return noStore(new Response(null, { status: 405 }));
  const url = new URL(request.url);
  const error = url.searchParams.get("error");
  const link = await readLink(request, env);
  // An app's sheet carries its own link session; the browser's is another sign-in.
  const sheet = await nativePending(request, env);
  const own = sheet?.link?.session
    ? requestWith(request, sheet.link.session)
    : request;
  const session = await loginSession(own, env, true).catch(() => null);
  const next = checkedReturn(link?.next ?? null) ?? "/go";
  const refuse = (response: Response) => {
    response.headers.set("Cache-Control", "no-store");
    response.headers.append("Set-Cookie", LINK_CLEAR);
    return response;
  };
  if (session?.audience === "link") {
    // The link session belongs to the one sign-in that started it, and ends with it.
    const ended = async (response: Response) => {
      await revokeSession(session, own, env);
      return refuse(response);
    };
    if (sheet?.link?.accountId !== session.accountId)
      return ended(await accessPage(request, env, "expired", 400, next));
    if (error === "account_already_linked_to_different_user")
      return ended(
        linkNoticePage(
          PROVIDER_TAKEN,
          next,
          url.origin,
          409,
          readAppearance(request),
          {
            method: sheet.link.method,
            close: `${finishPath(sheet.attempt)}&error=failed`,
          },
        ),
      );
    if (error)
      return ended(
        new Response(null, {
          status: 303,
          headers: {
            Location: `${finishPath(sheet.attempt)}&error=${error === "access_denied" ? "access_denied" : "failed"}`,
          },
        }),
      );
    // Only a provider this sheet's own link just made ends the link as done.
    if (
      !(await madeBySheet(
        env,
        sheet.link.accountId,
        sheet.link.method,
        sheet.attempt,
      ))
    )
      return ended(
        new Response(null, {
          status: 303,
          headers: { Location: `${finishPath(sheet.attempt)}&error=failed` },
        }),
      );
    const done = await onward(
      env,
      session,
      next,
      [await pendingCookie({ ...sheet, linked: true }, env)],
      sheet.attempt,
    );
    await revokeSession(session, own, env);
    return done;
  }
  // A sheet that is gone never ends as a link made on the web.
  if (url.searchParams.has("sheet"))
    return refuse(await accessPage(request, env, "expired", 400, next));
  if (error === "account_already_linked_to_different_user")
    return refuse(
      linkNoticePage(
        PROVIDER_TAKEN,
        next,
        url.origin,
        409,
        readAppearance(request),
        { method: link?.method === "email" ? undefined : link?.method },
      ),
    );
  if (error && (link?.method === "apple" || link?.method === "google"))
    return refuse(
      await accessPage(request, env, "link", 400, next, link.method),
    );
  if (error || !session || session.audience || session.method !== "discord")
    return refuse(await accessPage(request, env, "expired", 400, next));
  return onward(env, session, next);
}
