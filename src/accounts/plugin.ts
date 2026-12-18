import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { type Audience, lifetimeOf, type SignInMethodUsed } from "./lifetimes";

export const ISSUE_SESSION_PATH = "/sharpen/issue-session";

function issueInput(body: unknown) {
  const input = body as {
    accountId?: unknown;
    audience?: unknown;
    method?: unknown;
  } | null;
  if (
    !input ||
    typeof input.accountId !== "string" ||
    input.accountId.length < 1 ||
    input.accountId.length > 64 ||
    (input.audience !== undefined &&
      input.audience !== "activity" &&
      input.audience !== "review" &&
      input.audience !== "link") ||
    (input.method !== undefined &&
      input.method !== "discord" &&
      input.method !== "email")
  )
    return null;
  return {
    accountId: input.accountId,
    audience: input.audience as Audience | undefined,
    method: input.method as "discord" | "email" | undefined,
  };
}

/** A request's path below the base path, as the library's router sees it. */
function routePath(url: string, basePath: string) {
  const path = new URL(url).pathname.replace(/\/+$/, "") || "/";
  const base = basePath.replace(/\/+$/, "");
  if (!base) return path;
  if (path === base) return "/";
  return path.startsWith(`${base}/`) ? path.slice(base.length) : path;
}

/** Whether a disabled path with `:param` segments names this route path. The library compares disabled paths as plain strings. */
const namesRoute = (pattern: string, path: string) => {
  const want = pattern.split("/");
  const have = path.split("/");
  return (
    want.length === have.length &&
    want.every(
      (part, i) => part === have[i] || (part.startsWith(":") && have[i] !== ""),
    )
  );
};

/** Starts a session for an account from server code only. The session hooks decide its audience and end. */
export const sharpenSessions = () =>
  ({
    id: "sharpen-sessions",
    async onRequest(request, ctx) {
      const path = routePath(request.url, new URL(ctx.baseURL).pathname);
      const refused = (ctx.options.disabledPaths ?? []).some(
        (pattern) => pattern.includes("/:") && namesRoute(pattern, path),
      );
      if (refused)
        return { response: new Response("Not Found", { status: 404 }) };
    },
    // The bearer plugin copies a new session's signed token into a header page script can read. Bearer tokens come from `issueSession` only.
    async onResponse(response) {
      if (!response.headers.has("set-auth-token")) return;
      const headers = new Headers(response.headers);
      headers.delete("set-auth-token");
      const exposed = (headers.get("Access-Control-Expose-Headers") ?? "")
        .split(",")
        .map((name) => name.trim())
        .filter((name) => name && name.toLowerCase() !== "set-auth-token");
      if (exposed.length)
        headers.set("Access-Control-Expose-Headers", exposed.join(", "));
      else headers.delete("Access-Control-Expose-Headers");
      return {
        response: new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        }),
      };
    },
    endpoints: {
      issueSession: createAuthEndpoint(
        ISSUE_SESSION_PATH,
        {
          method: "POST",
          metadata: {
            SERVER_ONLY: true,
            $Infer: {
              body: {} as {
                accountId: string;
                audience?: Audience;
                method?: SignInMethodUsed;
              },
            },
          },
        },
        async (ctx) => {
          const input = issueInput(ctx.body);
          if (!input) throw new APIError("BAD_REQUEST");
          const session = await ctx.context.internalAdapter.createSession(
            input.accountId,
            false,
            { audience: input.audience ?? null, method: input.method ?? null },
          );
          const user =
            session &&
            (await ctx.context.internalAdapter.findUserById(input.accountId));
          if (!session || !user) throw new APIError("FORBIDDEN");
          const { audience } = session as { audience?: Audience | null };
          await setSessionCookie(ctx, { session, user }, false, {
            maxAge: lifetimeOf(audience),
          });
          return ctx.json({ token: session.token });
        },
      ),
    },
  }) satisfies BetterAuthPlugin;
