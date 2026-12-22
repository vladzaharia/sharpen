import { base64url } from "../bytes";
import { MARKER_BYTES, MARKER_COOKIE } from "../core/marker";
import { cookieDomain } from "../hosts";
import { SESSION_TOKEN_COOKIE } from "./session";

/** The longest a browser keeps a cookie. The marker ends with its session, not with time. */
const MARKER_SECONDS = 400 * 24 * 60 * 60;
const SESSION_VALUE = new RegExp(
  `^${SESSION_TOKEN_COOKIE.replace(".", "\\.")}=[^;]`,
);

const cookie = (value: string, seconds: number, domain?: string) =>
  `${MARKER_COOKIE}=${value}; ${domain ? `Domain=${domain}; ` : ""}Path=/; Max-Age=${seconds}; Secure; SameSite=Lax`;

/** Whether an answer gives the browser a session. */
export const startsSession = (headers: Headers) =>
  headers.getSetCookie().some((value) => SESSION_VALUE.test(value));

/** Sets a new marker beside a session that starts and clears it beside one that is signed out. `asked` is a signed-in page without a marker. */
export function markSession(url: string, headers: Headers, asked: boolean) {
  const domain = cookieDomain(new URL(url).hostname);
  const started = startsSession(headers);
  const ended =
    !started &&
    headers
      .getSetCookie()
      .some((value) => value.startsWith(`${SESSION_TOKEN_COOKIE}=`));
  if (!started && !ended && !asked) return;
  const value = ended
    ? ""
    : base64url(crypto.getRandomValues(new Uint8Array(MARKER_BYTES)));
  headers.append(
    "Set-Cookie",
    cookie(value, ended ? 0 : MARKER_SECONDS, domain),
  );
  // A copy on this host alone would sit beside the shared one.
  if (domain) headers.append("Set-Cookie", cookie("", 0));
}
