import {
  browserNavigation,
  checkedReturn,
  HANDOFF_PATH,
  handoffApproval,
  loginSession,
  readCookie,
  secretMatches,
  signCookie,
  uniqueCookie,
  validOrigin,
} from "../auth";
import { EMAIL_ALREADY, EMAIL_TAKEN } from "../copy";
import { readTheme } from "../core/theme";
import type { Env } from "../env";
import { bodyText } from "../request-body";
import { emailLinkPage, linkConfirmPage, linkNoticePage } from "../web-routes";
import { fromBrowser, peekLink, peekRequest, takeRequest } from "./email";
import { nonceOf } from "./email-routes";
import { nativePending } from "./native";
import { FINISH_PATH } from "./options";
import { addEmail } from "./self-routes";

export const LINK_COOKIE = "__Host-sharpen_link";
export interface PendingLink {
  method: "email";
  request: string;
  next: string;
  expires: number;
}
export const LINK_CLEAR = `${LINK_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;

const FORM = "application/x-www-form-urlencoded";

/** The attach this browser started and has not ended, or null for a missing, forged or expired cookie. */
export async function readLink(
  request: Request,
  env: Env,
): Promise<PendingLink | null> {
  const link = await readCookie<PendingLink>(
    uniqueCookie(request, LINK_COOKIE),
    env.SESSION_SECRET,
  );
  return link?.method === "email" && typeof link.request === "string"
    ? link
    : null;
}

const noStore = (response: Response) => {
  response.headers.set("Cache-Control", "no-store");
  return response;
};
const expired = (request: Request, clear = false) => {
  const url = new URL(request.url);
  const response = noStore(
    emailLinkPage(
      { kind: "expired" },
      url.origin,
      readTheme(request.headers.get("Cookie")),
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
  return new Response(null, {
    status: 303,
    headers: {
      Location: `/auth/discord?interactive=1&next=${encodeURIComponent(next)}`,
      "Cache-Control": "no-store",
      "Set-Cookie": `${LINK_COOKIE}=${await signCookie(pending, env.SESSION_SECRET)}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`,
    },
  });
}

/** After the attach, however it ends: back on its way, as a Discord sign-in would go. */
async function onward(
  request: Request,
  env: Env,
  session: { key: string },
  next: string,
  extra: string[] = [],
) {
  const sheet = Boolean(await nativePending(request, env));
  const headers = new Headers({
    Location: sheet ? FINISH_PATH : HANDOFF_PATH,
    "Cache-Control": "no-store",
  });
  headers.append("Set-Cookie", LINK_CLEAR);
  for (const value of extra) headers.append("Set-Cookie", value);
  if (!sheet)
    headers.append(
      "Set-Cookie",
      await handoffApproval(env, session, next, false),
    );
  return new Response(null, { status: 303, headers });
}

/** The confirmation after Discord: Link attaches the address, only for the Discord-started session in the browser that asked. */
export async function linkRoute(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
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
      return new Response(null, { status: 403 });
  } else if (!browserNavigation(request))
    return noStore(new Response(null, { status: 400 }));
  const link = await readLink(request, env);
  const browser = nonceOf(request);
  const asked =
    link && browser
      ? await peekRequest(env, { id: link.request, browser })
      : null;
  if (
    !session ||
    session.audience ||
    session.method !== "discord" ||
    !link ||
    !asked?.address
  )
    return expired(request);
  const next = checkedReturn(link.next) ?? "/go";
  const theme = readTheme(request.headers.get("Cookie"));
  if (!post)
    return noStore(
      linkConfirmPage(
        asked.address,
        session.name,
        session.csrf,
        next,
        url.origin,
        theme,
      ),
    );
  if (params?.get("choice") === "cancel")
    return onward(request, env, session, next);
  const taken = await takeRequest(env, {
    id: link.request,
    browser: browser ?? "",
    purpose: "not-linked",
  });
  if (!taken?.address) return expired(request, true);
  const added = await addEmail(env, session.accountId, taken.address);
  if (added === "added") return onward(request, env, session, next);
  const response = noStore(
    linkNoticePage(
      added === "taken" ? EMAIL_TAKEN : EMAIL_ALREADY,
      next,
      url.origin,
      added === "taken" ? 409 : 400,
      theme,
    ),
  );
  response.headers.append("Set-Cookie", LINK_CLEAR);
  return response;
}
