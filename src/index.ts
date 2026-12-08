import stylesheet from "../web/app.css?raw";
import app from "../web/app.js?raw";
import html from "../web/index.html?raw";
import { authenticate, authRoute, validCsrf } from "./auth";
import { discordRequest, verifyDiscordRequest } from "./discord";
import { privateReply } from "./discord-ui";
import type { Env } from "./env";
import { InputError } from "./model";
import { profileRoute } from "./profile-routes";
import { isInteraction, isSnowflake } from "./protocol";

export { Workshop } from "./workshop";

const security = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https://cdn.shopify.com https://cdn.discordapp.com; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
  "Cache-Control": "no-store",
};
async function bodyText(request: Request, limit = 65536): Promise<string> {
  if (Number(request.headers.get("Content-Length")) > limit)
    throw new InputError("Request too large.");
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let total = 0;
  let result = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw new InputError("Request too large.");
      }
      result += decoder.decode(value, { stream: true });
    }
    return result + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}
async function route(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const url = new URL(request.url);
  const profileResponse = await profileRoute(request, env);
  if (profileResponse) return profileResponse;
  const configured = Boolean(
    env.DISCORD_APPLICATION_ID &&
      env.DISCORD_PUBLIC_KEY &&
      env.DISCORD_BOT_TOKEN,
  );
  if (url.pathname === "/health" && request.method === "GET") {
    if (configured)
      ctx.waitUntil(
        env.WORKSHOPS.getByName("member-directory").bootstrapGuildDirectory(),
      );
    return Response.json({
      status: configured ? "ok" : "setup_required",
      service: "sharpen",
      version: "0.2.0",
    });
  }
  if (url.pathname === "/" && request.method === "GET")
    return new Response(html, {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  if (url.pathname === "/app.js" && request.method === "GET")
    return new Response(app, {
      headers: { "Content-Type": "text/javascript; charset=utf-8" },
    });
  if (url.pathname === "/app.css" && request.method === "GET")
    return new Response(stylesheet, {
      headers: { "Content-Type": "text/css; charset=utf-8" },
    });
  if (url.pathname.startsWith("/auth/")) return authRoute(request, env);
  if (url.pathname.startsWith("/api/")) {
    let auth: Awaited<ReturnType<typeof authenticate>>;
    try {
      auth = await authenticate(request, env);
    } catch {
      return Response.json(
        { error: "Unable to verify current Discord membership." },
        { status: 503 },
      );
    }
    if (!auth)
      return Response.json({ error: "Sign in with Discord." }, { status: 401 });
    const workshop = env.WORKSHOPS.getByName(env.DISCORD_GUILD_ID);
    if (!(await workshop.authorized(auth.actor)))
      return Response.json(
        { error: "Operator access required." },
        { status: 403 },
      );
    if (request.method === "GET" && url.pathname === "/api/dashboard") {
      const dashboard = await workshop.dashboard(auth.actor);
      const [channels, roles] = await Promise.all([
        discordRequest<{ id: string; name: string; type: number }[]>(
          "GET",
          `/guilds/${env.DISCORD_GUILD_ID}/channels`,
          undefined,
          env.DISCORD_BOT_TOKEN,
        ),
        discordRequest<{ id: string; name: string; managed: boolean }[]>(
          "GET",
          `/guilds/${env.DISCORD_GUILD_ID}/roles`,
          undefined,
          env.DISCORD_BOT_TOKEN,
        ),
      ]);
      return Response.json({
        ...dashboard,
        csrf: auth.csrf,
        channels:
          channels
            ?.filter((c) => c.type === 0 || c.type === 5)
            .map((c) => ({ id: c.id, name: c.name })) ?? [],
        roles:
          roles
            ?.filter((r) => !r.managed && r.id !== env.DISCORD_GUILD_ID)
            .map((r) => ({ id: r.id, name: r.name })) ?? [],
      });
    }
    if (request.method !== "POST")
      return Response.json({ error: "Method not allowed." }, { status: 405 });
    if (
      request.headers.get("Origin") !== url.origin ||
      !(await validCsrf(request, auth.csrf)) ||
      !request.headers.get("Content-Type")?.startsWith("application/json")
    )
      return Response.json(
        { error: "Invalid request origin or CSRF token." },
        { status: 403 },
      );
    if (url.pathname === "/api/logout")
      return Response.json(
        { signedOut: true },
        {
          headers: {
            "Set-Cookie":
              "sharpen_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
          },
        },
      );
    if (url.pathname !== "/api/action")
      return Response.json({ error: "Not found." }, { status: 404 });
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(await bodyText(request));
    } catch {
      return Response.json({ error: "Invalid request." }, { status: 400 });
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload))
      return Response.json({ error: "Invalid request." }, { status: 400 });
    if (payload.action === "schedule" || payload.action === "panel") {
      if (!isSnowflake(payload.channelId))
        return Response.json(
          { error: "Choose a Discord channel." },
          { status: 400 },
        );
      const channel = await discordRequest<{ guild_id?: string; type: number }>(
        "GET",
        `/channels/${payload.channelId}`,
        undefined,
        env.DISCORD_BOT_TOKEN,
      );
      if (
        channel?.guild_id !== env.DISCORD_GUILD_ID ||
        ![0, 5].includes(channel.type)
      )
        return Response.json(
          { error: "Choose a text channel in this server." },
          { status: 400 },
        );
    }
    return Response.json(
      await workshop.mutate(auth.actor, env.DISCORD_GUILD_ID, payload),
    );
  }
  if (url.pathname !== "/interactions")
    return new Response("Not found", { status: 404 });
  if (request.method !== "POST")
    return new Response("Method not allowed", {
      status: 405,
      headers: { Allow: "POST" },
    });
  if (!configured)
    return new Response("Discord setup required", { status: 503 });
  let body: string;
  try {
    body = await bodyText(request);
  } catch {
    return new Response("Payload too large", { status: 413 });
  }
  if (!(await verifyDiscordRequest(request, body, env.DISCORD_PUBLIC_KEY)))
    return new Response("Invalid signature", { status: 401 });
  let interaction: unknown;
  try {
    interaction = JSON.parse(body);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }
  if (!isInteraction(interaction))
    return new Response("Invalid interaction", { status: 400 });
  if (interaction.type === 1) return Response.json({ type: 1 });
  if (interaction.application_id !== env.DISCORD_APPLICATION_ID)
    return new Response("Wrong application", { status: 403 });
  if (
    !isSnowflake(interaction.guild_id) ||
    !isSnowflake(interaction.channel_id) ||
    !interaction.member
  )
    return Response.json(privateReply("Use this bot in a server channel."));
  if (env.DISCORD_GUILD_ID && interaction.guild_id !== env.DISCORD_GUILD_ID)
    return Response.json(
      privateReply("This bot is not configured for this server."),
    );
  try {
    return Response.json(
      await env.WORKSHOPS.getByName(interaction.guild_id).handle(interaction),
    );
  } catch {
    console.error(JSON.stringify({ event: "interaction_failed" }));
    return Response.json(
      privateReply("Couldn’t complete that request. Please try again."),
    );
  }
}
export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await route(request, env, ctx);
    } catch (error) {
      // RPC errors preserve the message but not always the original prototype.
      const input =
        error instanceof InputError ||
        (error instanceof Error && error.name === "InputError");
      console.error(JSON.stringify({ event: "request_failed", input }));
      response = Response.json(
        {
          error:
            input && error instanceof Error
              ? error.message
              : "Couldn’t complete the request.",
        },
        { status: input ? 400 : 500 },
      );
    }
    const secured = new Response(response.body, response);
    for (const [name, value] of Object.entries(security))
      secured.headers.set(name, value);
    if (secured.headers.get("Content-Type") === "image/svg+xml")
      secured.headers.set(
        "Content-Security-Policy",
        "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; sandbox",
      );
    return secured;
  },
} satisfies ExportedHandler<Env>;
