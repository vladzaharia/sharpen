import {
  browserNavigation,
  checkedReturn,
  HANDOFF_PATH,
  handoffApproval,
  loginSession,
  uniqueCookie,
  validOrigin,
} from "../auth";
import { base64url } from "../bytes";
import { nativeClient } from "../core/native-client";
import { readAppearance, readWorn } from "../core/theme";
import type { Env } from "../env";
import { publicUrl } from "../hosts";
import { bodyText } from "../request-body";
import { reviewDestination } from "../review/access";
import { signedServer } from "../server-brand";
import {
  type EmailLinkPage,
  emailLinkPage,
  signInPage,
  unknownEmailPage,
} from "../web-routes";
import { signInDemo } from "./demo";
import {
  askToSignIn,
  EMAIL_BROWSER_COOKIE,
  type EmailRequest,
  fromBrowser,
  networkOf,
  normalEmail,
  peekLink,
  plainCode,
  takeCode,
  takeLink,
} from "./email";
import { EMAIL_REQUEST_SECONDS } from "./lifetimes";
import { leavesHost } from "./moving";
import {
  finishPath,
  nativeInProgress,
  nativePending,
  type Pending,
} from "./native";
import { countOne } from "./rate";
import { issueSession, startedClears } from "./session";
import { isDemoUsername } from "./username";

const NONCE = /^[A-Za-z0-9_-]{43}$/;
const REQUEST_ID = /^[0-9a-f-]{36}$/;
const CODE = /^[0-9]{8}$/;
const EMAIL_COOKIE_CLEAR = `${EMAIL_BROWSER_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;
const emailCookie = (nonce: string) =>
  `${EMAIL_BROWSER_COOKIE}=${nonce}; Path=/; Max-Age=${EMAIL_REQUEST_SECONDS}; Secure; HttpOnly; SameSite=Lax`;

export const nonceOf = (request: Request) => {
  const value = uniqueCookie(request, EMAIL_BROWSER_COOKIE);
  return value && NONCE.test(value) ? value : undefined;
};

// Multiple sign-in sheets can use the same system browser cookie jar. The
// verifier belongs to just the sheet that requested it, even for the same game.
async function browserBinding(nonce: string, sheet?: string) {
  if (!sheet) return nonce;
  const input = new TextEncoder().encode(
    JSON.stringify(["app-email", nonce, sheet]),
  );
  return base64url(
    new Uint8Array(await crypto.subtle.digest("SHA-256", input)),
  );
}

async function page(
  request: Request,
  env: Env,
  next: string,
  step: Parameters<typeof signInPage>[4],
  extra: string[] = [],
) {
  const url = new URL(request.url);
  const response = signInPage(
    next,
    await signedServer(env, next),
    url.origin,
    readWorn(request),
    step,
    request.headers.get("User-Agent") ?? "",
    url.searchParams.get("sheet") ?? undefined,
    env,
  );
  for (const value of extra) response.headers.append("Set-Cookie", value);
  return response;
}

/** The person's own sign-in is never replaced: a browser that already holds a session goes back to the sign-in page, unless an app's sheet is signing in. */
async function heldSession(request: Request, env: Env) {
  const held = await loginSession(request, env, true);
  const sheet = await nativeInProgress(request, env, held);
  return { sheet, held: Boolean(!sheet && held) };
}

/** Back to sign-in, which sends a signed-in person on to `next` when there is one. Only a checked destination is carried. */
const backToSignIn = (url: URL, next?: string | null) => {
  const response = new Response(null, {
    status: 303,
    headers: {
      Location: publicUrl(
        next ? `/signin?next=${encodeURIComponent(next)}` : "/signin",
        url.origin,
      ),
      "Cache-Control": "no-store",
    },
  });
  // The next step may leave this host, which a posted form may not be redirected to.
  return next ? leavesHost(response) : response;
};

/** The same ending for a code and a link: a new session, never one the browser held. */
async function signedIn(
  request: Request,
  env: Env,
  asked: EmailRequest,
  sheet: Pending | null,
): Promise<Response | null> {
  const url = new URL(request.url);
  const issued = await issueSession(
    env,
    url.origin,
    asked.accountId ?? "",
    undefined,
    "email",
  ).catch(() => null);
  if (!asked.accountId || !issued) return null;
  const headers = new Headers({
    Location: sheet ? finishPath(sheet.attempt) : HANDOFF_PATH,
    "Cache-Control": "no-store",
  });
  for (const value of [
    ...issued.setCookie,
    ...startedClears(request.url),
    EMAIL_COOKIE_CLEAR,
  ])
    headers.append("Set-Cookie", value);
  if (!sheet)
    headers.append(
      "Set-Cookie",
      await handoffApproval(
        env,
        issued.session,
        checkedReturn(asked.next) ?? "/go",
        true,
      ),
    );
  const response = new Response(null, { status: 303, headers });
  return sheet ? leavesHost(response) : response;
}

async function demoAddress(env: Env, address: string) {
  return Boolean(
    await env.ACCOUNTS.prepare(
      `SELECT 1 FROM "user" WHERE "kind" = 'demo' AND "disabledAt" IS NULL AND "username" = ?1`,
    )
      .bind(address)
      .first(),
  );
}

const LOOKUP_WINDOW_MS = 10 * 60_000;
const LOOKUP_MAX = 20;

/** Counts one demo-address lookup against the visitor's address, in the library's rate-limit table: the same 20 in 10 minutes the email step gives. */
async function lookupAllowed(env: Env, ip: string) {
  const key = `demo-lookup\0${networkOf(ip)}`;
  return (await countOne(env, key, LOOKUP_WINDOW_MS)) <= LOOKUP_MAX;
}

async function askStep(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  params: URLSearchParams,
  next: string,
) {
  const url = new URL(request.url);
  const typed = (params.get("email") ?? "").trim().toLowerCase();
  // A demo address has no mailbox: it goes straight to its password.
  if (reviewDestination(next) && isDemoUsername(typed)) {
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    if (!(await lookupAllowed(env, ip)))
      return page(request, env, next, {
        kind: "email",
        error: "limited",
        typed,
      });
    if (await demoAddress(env, typed))
      return page(request, env, next, { kind: "password", address: typed });
  }
  const address = normalEmail(typed);
  if (!address)
    return page(request, env, next, {
      kind: "email",
      error: "invalid",
      typed,
    });
  const held = await loginSession(request, env, true);
  const sheet = await nativeInProgress(request, env, held);
  if (!sheet && url.searchParams.has("sheet")) return backToSignIn(url);
  const native = Boolean(
    sheet || nativeClient(request.headers.get("User-Agent") ?? ""),
  );
  const browser =
    nonceOf(request) ?? base64url(crypto.getRandomValues(new Uint8Array(32)));
  const asked = await askToSignIn(env, ctx, {
    address,
    ip: request.headers.get("CF-Connecting-IP") ?? "unknown",
    browser: await browserBinding(browser, sheet?.attempt),
    native,
    next,
    origin: url.origin,
  });
  if ("limited" in asked) {
    // Asked again from the code page: the code already sent still works there.
    const sent = params.get("request");
    return page(
      request,
      env,
      next,
      sent && REQUEST_ID.test(sent)
        ? { kind: "code", address, request: sent, error: "limited" }
        : { kind: "email", error: "limited", typed },
    );
  }
  return page(
    request,
    env,
    next,
    {
      kind: "code",
      address,
      request: asked.id,
      again: params.has("request"),
    },
    [emailCookie(browser)],
  );
}

async function codeStep(
  request: Request,
  env: Env,
  params: URLSearchParams,
  next: string,
) {
  const id = params.get("request");
  const code = plainCode(params.get("code") ?? "");
  const address = normalEmail(params.get("email"));
  if (!id || !REQUEST_ID.test(id) || !address)
    return outOfDate(request, env, 400, { next, email: address ?? undefined });
  const { sheet, held } = await heldSession(request, env);
  const url = new URL(request.url);
  if (held || (!sheet && url.searchParams.has("sheet")))
    return backToSignIn(url, held ? next : null);
  const again = (error: "wrong") =>
    page(request, env, next, {
      kind: "code",
      address,
      request: id,
      error,
      ...(CODE.test(code) && { code }),
    });
  if (!CODE.test(code)) return again("wrong");
  const taken = await takeCode(env, {
    id,
    code,
    // A browser without the cookie cannot spend a code, and is told the same as a wrong one.
    bound: {
      browser: await browserBinding(
        nonceOf(request) ?? "A".repeat(43),
        sheet?.attempt,
      ),
    },
  });
  if ("error" in taken)
    return taken.error === "wrong"
      ? again("wrong")
      : page(
          request,
          env,
          next,
          { kind: "email", error: taken.error, typed: address },
          [EMAIL_COOKIE_CLEAR],
        );
  return (
    (await signedIn(request, env, taken.request, sheet)) ??
    page(request, env, next, {
      kind: "email",
      error: "expired",
      typed: address,
    })
  );
}

/** Every sign-in step of the one email field posts here. The caller has already checked the origin and the form. */
export async function emailStep(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  params: URLSearchParams,
): Promise<Response> {
  const step = params.get("step");
  const next = checkedReturn(params.get("next"));
  const sheet = new URL(request.url).searchParams.has("sheet");
  // A page left open too long posts what is no longer taken. The address is kept.
  const invalid = () =>
    outOfDate(request, env, 400, {
      next: next ?? undefined,
      email:
        normalEmail(params.get("email") ?? params.get("username")) ?? undefined,
    });
  if (!next) return invalid();
  // Do not strip a stale or swapped attempt and turn it into a new web login.
  if (sheet) {
    const pending = await nativePending(request, env);
    if (!pending || pending.approved || pending.next !== next) return invalid();
  }
  if (step === "email")
    // Send again on the code page also names the request it follows.
    return params.size === (params.has("request") ? 4 : 3)
      ? askStep(request, env, ctx, params, next)
      : invalid();
  if (step === "code")
    return params.size === 5 ? codeStep(request, env, params, next) : invalid();
  if (step === "password" && params.size === 4) {
    const result = await signInDemo(request, env, params);
    if (result instanceof Response) return result;
    return page(request, env, result, {
      kind: "password",
      address: params.get("username") ?? "",
      error: "wrong",
    });
  }
  return invalid();
}

const noStore = (response: Response) => {
  response.headers.set("Cache-Control", "no-store");
  return response;
};
const linkPage = (request: Request, view: EmailLinkPage) => {
  const url = new URL(request.url);
  return noStore(emailLinkPage(view, url.origin, readAppearance(request)));
};

const outOfDate = async (
  request: Request,
  env: Env,
  status: 400 | 403,
  kept: { next?: string; email?: string } = {},
) => {
  // Only the sign-in this browser is in the middle of can hand its sheet back.
  const pending = await nativePending(request, env);
  return linkPage(request, {
    kind: "out-of-date",
    status,
    sheet: new URL(request.url).searchParams.has("sheet"),
    close:
      pending && !pending.approved
        ? `${finishPath(pending.attempt)}&error=failed`
        : undefined,
    ...kept,
  });
};

/** The page a mailed link opens, and the one tap that spends it. A GET never signs anyone in. */
export async function emailLinkRoute(
  request: Request,
  env: Env,
): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET") {
    if (!browserNavigation(request))
      return noStore(new Response(null, { status: 400 }));
    const token = url.searchParams.get("token") ?? "";
    const asked = await peekLink(env, token);
    if (!asked) return linkPage(request, { kind: "expired" });
    if (asked.purpose === "not-linked") {
      if (asked.native || !(await fromBrowser(asked, nonceOf(request))))
        return linkPage(request, { kind: "not-linked" });
      return noStore(
        unknownEmailPage(
          token,
          asked.next,
          url.origin,
          readAppearance(request),
        ),
      );
    }
    if (asked.native) return linkPage(request, { kind: "in-app" });
    if (!(await fromBrowser(asked, nonceOf(request))))
      return linkPage(request, { kind: "elsewhere", next: asked.next });
    return linkPage(request, { kind: "continue", token, next: asked.next });
  }
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (
    !validOrigin(request, env) ||
    request.headers.get("Origin") !== url.origin
  )
    return outOfDate(request, env, 403);
  if (
    request.headers.get("Content-Type")?.split(";")[0]?.trim() !==
    "application/x-www-form-urlencoded"
  )
    return outOfDate(request, env, 400);
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(await bodyText(request, 256));
  } catch {
    return outOfDate(request, env, 400);
  }
  const token = params.get("token");
  if (params.size !== 1 || !token) return outOfDate(request, env, 400);
  const { sheet, held } = await heldSession(request, env);
  const asked = await peekLink(env, token);
  const browser = nonceOf(request);
  if (held || sheet || url.searchParams.has("sheet"))
    return backToSignIn(
      url,
      // The destination is followed only for the browser that asked for the link.
      held && asked && (await fromBrowser(asked, browser))
        ? checkedReturn(asked.next)
        : null,
    );
  const expired = () => linkPage(request, { kind: "expired" });
  if (!asked || asked.native || asked.purpose !== "sign-in" || !browser)
    return expired();
  const taken = await takeLink(env, { token, bound: { browser } });
  if (!taken) return expired();
  return (await signedIn(request, env, taken, null)) ?? expired();
}
