import { CONTINUE } from "../copy";
import { readAppearance } from "../core/theme";
import { escapeHtml, shell } from "../web-routes";

const onward = new WeakSet<Response>();

/** Marks a redirect on this host whose next step leads to another one. */
export function leavesHost(response: Response) {
  onward.add(response);
  return response;
}

/** `form-action 'self'` also covers the redirects after a posted form, so a browser stops at the first one that
 * leaves the host. A post is answered with a page that moves on by itself instead. It is made last: a sheet's
 * sign-in is recognised by its Location, and its session leaves the shared cookies there. */
export function afterPost(
  request: Request,
  response: Response,
  secured: Response,
) {
  const location = secured.headers.get("Location");
  if (request.method !== "POST" || secured.status !== 303 || !location)
    return secured;
  const target = new URL(location, request.url);
  const { origin } = new URL(request.url);
  if (!onward.has(response) && target.origin === origin) return secured;
  const headers = new Headers(secured.headers);
  headers.delete("Location");
  headers.set("Refresh", `0;url=${target.href}`);
  headers.set("Content-Type", "text/html; charset=utf-8");
  const { pathname } = new URL(request.url);
  const lines =
    pathname === "/auth/logout"
      ? ["Signing", "you out"]
      : pathname.startsWith("/auth/link/")
        ? ["Linking", "your account"]
        : // The one form that comes back to its own page picks a theme.
          target.href === request.url
          ? ["Saving", "your theme"]
          : ["Signing", "you in"];
  return new Response(
    shell({
      title: lines.join(" "),
      customize: false,
      stage: {
        step: "say",
        lines,
        emblem: { app: "auth" },
      },
      actions: `<a class="button button--primary" href="${escapeHtml(target.href)}">${CONTINUE}</a>`,
      origin,
      ...readAppearance(request),
    }).body,
    { headers },
  );
}
