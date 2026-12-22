import { appLanding } from "./apps";
import {
  checkedReturn,
  HANDOFF_CLEAR,
  handoffDestination,
  loginSession,
  managedServers,
  type SignedIn,
  signIns,
} from "./auth";
import { entryApp } from "./core/sweater";
import { readTheme } from "./core/theme";
import type { Env } from "./env";
import { loginReturnUrl, publicUrl } from "./hosts";
import type { PlayerIdentity } from "./player/registration";
import { sessionWorkshop } from "./review/access";
import { BRAND_WAIT_MS } from "./server-name";
import { handoffPage, serverOf } from "./web-routes";

async function destination(
  request: Request,
  env: Env,
  session: SignedIn,
  next: string,
) {
  const { pathname, searchParams } = new URL(next, request.url);
  const { guild } = serverOf(next);
  if (
    pathname === "/go" ||
    (pathname === "/apps" && searchParams.get("from") !== "app")
  ) {
    if (checkedReturn(searchParams.get("next"))) return { next };
    const { direct, home, identity } = await appLanding(
      request,
      env,
      session,
      guild,
    );
    if (!direct && pathname === "/apps") searchParams.set("from", "app");
    return {
      next: direct ?? (pathname === "/apps" ? `/apps?${searchParams}` : home),
      identity,
    };
  }

  // A printed label owns its server. Never guess from a saved server or a link parameter.
  if (/^\/s\//i.test(pathname) || (!entryApp(next) && pathname !== "/apps"))
    return { next };
  // Run the workspace's normal first listing here, so its request reads the same
  // session cache. Only a fresh Discord response may supply the viewer's name.
  const members: { id: string; name: string; roles: string[] }[] = [];
  const self = pathname === "/profile" && !searchParams.get("id");
  await managedServers(
    session,
    env,
    self || pathname === "/apps",
    (id, name, roles) => {
      if (!guild || guild === id) members.push({ id, name, roles });
    },
  );
  const member = members.length === 1 && members[0];
  if (!member) return { next };
  const identity = await sessionWorkshop(
    env,
    session,
    member.id,
  ).signInIdentity({
    id: session.id,
    name: member.name,
    roles: member.roles,
  });
  return { next, identity };
}

/** A clean browser URL, separate from the OAuth callback. Losing the optional
 * artwork must never lose the approved deep link or change its authorization. */
export async function signInHandoff(request: Request, env: Env) {
  const { origin } = new URL(request.url);
  const redirect = (target: string) =>
    new Response(null, {
      status: 302,
      headers: { Location: target, "Set-Cookie": HANDOFF_CLEAR },
    });
  const account = publicUrl("/signin", origin);
  const read = await loginSession(request, env).catch(() => null);
  const approval = read && (await handoffDestination(request, env, read));
  if (!approval) return redirect(account);
  // A cross-origin redirect from the demo form violates form-action 'self'.
  // Give its isolated team time to initialize and always land on Auth first.
  const { form } = approval;
  // A form may not be redirected off its origin, so a page someone asked for
  // is opened by the handoff page, with or without a sweater to show.
  const asked = new URL(approval.next, origin).pathname !== "/go";
  const open = (next: string, identity?: PlayerIdentity) => {
    const page = handoffPage(
      identity ?? { name: read.name, number: "" },
      next,
      origin,
      readTheme(request.headers.get("Cookie")),
    );
    page.headers.append("Set-Cookie", HANDOFF_CLEAR);
    return page;
  };
  const fallback = () =>
    !form
      ? redirect(loginReturnUrl(approval.next, origin))
      : asked
        ? open(approval.next)
        : redirect(account);
  const confirmed = async () => {
    const session = await loginSession(request, env, true);
    if (
      !session ||
      !(await signIns(env, session.key).claimSignInHandoff(
        session.key,
        approval.expires,
      ))
    )
      return redirect(account);
    const result = await destination(request, env, session, approval.next);
    if (!result.identity?.number && !(form && asked))
      return redirect(form ? account : loginReturnUrl(result.next, origin));
    if (
      !(await loginSession(request, env, true)) ||
      approval.expires <= Date.now()
    )
      return redirect(account);
    return open(result.next, result.identity);
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (form) return await confirmed();
    return await Promise.race([
      confirmed(),
      new Promise<Response>((resolve) => {
        timer = setTimeout(() => resolve(fallback()), BRAND_WAIT_MS);
      }),
    ]);
  } catch {
    return fallback();
  } finally {
    clearTimeout(timer);
  }
}
