import encoder from "uqr?raw";
import decoder from "jsqr/dist/jsQR.js?raw";
import profileCss from "../web/profiles.css?raw";
import profileHtml from "../web/profiles.html?raw";
import profileJs from "../web/profiles.js?raw";
import {
  type authenticate,
  guildActor,
  loginSession,
  managedServers,
  validCsrf,
  validOrigin,
} from "./auth";
import { discordRequest } from "./discord";
import type { Env } from "./env";
import { HOLLOW_CATALOG } from "./hollows";
import font from "./jersey-font.json";
import labelIcon from "./label-icon.json";
import { type LabelHeight, type LabelVariant, labelSvg, qrSvg } from "./labels";
import { InputError } from "./model";
import { validCode } from "./profiles";
import { isSnowflake } from "./protocol";

const jsonError = (error: string, status = 400) =>
  Response.json({ error }, { status });
async function input(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new InputError("Invalid request.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 400000) {
        await reader.cancel();
        throw new InputError("Image or request too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new InputError("Invalid request.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new InputError("Invalid request.");
  return data as Record<string, unknown>;
}
export async function profileRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (request.method === "GET") {
    if (
      ["/profile", "/profiles", "/teams", "/labels", "/scan"].includes(
        url.pathname,
      ) ||
      /^\/[sS]\/[0-9A-HJKMNP-TV-Z]{12}$/i.test(url.pathname)
    )
      return new Response(profileHtml, {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    for (const [path, body, type] of [
      ["/profiles.js", profileJs, "text/javascript"],
      ["/profiles.css", profileCss, "text/css"],
      ["/qr-decoder.js", decoder, "text/javascript"],
      ["/qr-encoder.js", encoder, "text/javascript"],
    ])
      if (url.pathname === path)
        return new Response(body, {
          headers: { "Content-Type": `${type}; charset=utf-8` },
        });
    if (url.pathname === "/jersey.ttf")
      return new Response(
        Uint8Array.from(atob(font.data), (c) => c.charCodeAt(0)),
        { headers: { "Content-Type": "font/ttf" } },
      );
    if (url.pathname === "/api/label") {
      const code = (url.searchParams.get("code") ?? "").toUpperCase();
      if (!validCode(code)) return jsonError("Invalid label.");
      const guildId =
        await env.WORKSHOPS.getByName("label-directory").resolveLabel(code);
      return guildId
        ? Response.json({ guildId })
        : jsonError("QR code not found.", 404);
    }
  }
  if (url.pathname === "/api/profile-servers" && request.method === "GET") {
    const session = await loginSession(request, env);
    if (!session) return jsonError("Sign in with Discord.", 401);
    return Response.json({ servers: await managedServers(session, env, true) });
  }
  const paths = [
    "/api/profile",
    "/api/profiles",
    "/api/teams",
    "/api/profile-action",
    "/api/profile-qr",
    "/api/profile-label",
    "/api/team-logo",
    "/api/emoji-image",
    "/api/labels",
    "/api/label-details",
  ];
  if (!paths.includes(url.pathname)) return null;
  const guildId =
    url.searchParams.get("guild") ||
    request.headers.get("X-Sharpen-Guild") ||
    env.DISCORD_GUILD_ID;
  if (!isSnowflake(guildId)) return jsonError("Choose a Discord server.");
  let auth: Awaited<ReturnType<typeof authenticate>>;
  try {
    const session = await loginSession(request, env);
    if (!session) return jsonError("Sign in with Discord.", 401);
    const actor = await guildActor(session, guildId, env);
    if (!actor) return jsonError("Discord server access required.", 403);
    auth = { actor, csrf: session.csrf, guildId };
  } catch {
    return jsonError("Unable to verify Discord membership.", 503);
  }
  const workshop = env.WORKSHOPS.getByName(guildId);
  const operator = await workshop.authorized(auth.actor);
  await workshop.bootstrap(guildId);
  if (request.method === "GET") {
    if (url.pathname === "/api/label-details" && !operator)
      return jsonError("Operator access required.", 403);
    if (url.pathname === "/api/label-details")
      return Response.json({
        ...(await workshop.labelDetails(
          auth.actor,
          url.searchParams.get("code") ?? "",
        )),
        csrf: auth.csrf,
        operator,
        guildId,
      });
    if (url.pathname === "/api/profile") {
      if (
        !operator &&
        (url.searchParams.get("code") ||
          (url.searchParams.get("id") &&
            url.searchParams.get("id") !== auth.actor.id))
      )
        return jsonError("Operator access required.", 403);
      const profile = await workshop.profile(
        auth.actor,
        url.searchParams.get("id") || auth.actor.id,
        url.searchParams.get("code") || undefined,
        guildId,
      );
      return Response.json({
        profile: operator ? profile : { ...profile, codes: [] },
        equipment: operator
          ? await workshop.equipmentDescriptor(auth.actor, guildId)
          : undefined,
        teams: operator
          ? await workshop.teams(auth.actor)
          : await workshop.profileTeams(),
        hollows: HOLLOW_CATALOG,
        csrf: auth.csrf,
        operator,
        guildId,
      });
    }
    if (!operator) return jsonError("Operator access required.", 403);
    if (url.pathname === "/api/labels")
      return Response.json({
        labelIcon: labelIcon.data,
        ...(await workshop.labelInventory(
          auth.actor,
          url.searchParams.get("q") ?? "",
          url.searchParams.get("state") ?? "",
          url.searchParams.get("batch") ?? "",
          Number(url.searchParams.get("offset") || 0),
        )),
        csrf: auth.csrf,
        guildId,
      });
    if (url.pathname === "/api/profiles")
      return Response.json({
        ...(await workshop.profileDirectory(
          auth.actor,
          url.searchParams.get("q") ?? "",
          Number(url.searchParams.get("offset") || 0),
        )),
        hollows: HOLLOW_CATALOG,
        csrf: auth.csrf,
        guildId,
      });
    if (url.pathname === "/api/teams") {
      const [roles, appEmojis, guildEmojis] = await Promise.all([
        discordRequest<{ id: string; name: string; managed: boolean }[]>(
          "GET",
          `/guilds/${guildId}/roles`,
          undefined,
          env.DISCORD_BOT_TOKEN,
        ),
        discordRequest<{
          items: { id: string; name: string; animated?: boolean }[];
        }>(
          "GET",
          `/applications/${env.DISCORD_APPLICATION_ID}/emojis`,
          undefined,
          env.DISCORD_BOT_TOKEN,
        ),
        discordRequest<{ id: string; name: string; animated?: boolean }[]>(
          "GET",
          `/guilds/${guildId}/emojis`,
          undefined,
          env.DISCORD_BOT_TOKEN,
        ),
      ]);
      return Response.json({
        teams: await workshop.teams(auth.actor),
        roles: roles?.filter((r) => !r.managed && r.id !== guildId) ?? [],
        emojis: [...(appEmojis?.items ?? []), ...(guildEmojis ?? [])],
        csrf: auth.csrf,
        guildId,
      });
    }
    if (
      url.pathname === "/api/profile-qr" ||
      url.pathname === "/api/profile-label"
    ) {
      const code = url.searchParams.get("code") ?? "";
      const { profile, label } = await workshop.labelDetails(auth.actor, code);
      let svg: string;
      if (url.pathname === "/api/profile-qr") svg = qrSvg(code);
      else {
        const variant = url.searchParams.get("variant") || "compact";
        if (!["compact", "player", "team"].includes(variant))
          return jsonError("Choose a label variant.");
        let logo: string | undefined;
        if (variant === "team" && profile?.team?.logo_emoji_id) {
          const response = await fetch(
            `https://cdn.discordapp.com/emojis/${profile.team.logo_emoji_id}.png?size=128`,
            { signal: AbortSignal.timeout(5000) },
          );
          if (!response.ok) {
            await response.body?.cancel();
            throw new InputError("Team logo unavailable.");
          }
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (bytes.length > 512000)
            throw new InputError("Team logo too large.");
          logo = `data:image/png;base64,${btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""))}`;
        }
        const height = Number(url.searchParams.get("size") || 1.25);
        if (![1, 1.25, 1.5].includes(height))
          return jsonError("Choose a label height.");
        svg = labelSvg(
          profile,
          code,
          variant as LabelVariant,
          logo,
          undefined,
          height as LabelHeight,
          label.label,
        );
      }
      return new Response(svg, {
        headers: {
          "Content-Type": "image/svg+xml",
          ...(url.searchParams.has("download")
            ? {
                "Content-Disposition": `attachment; filename="sharpen-${code}.svg"`,
              }
            : {}),
        },
      });
    }
    if (url.pathname === "/api/emoji-image") {
      const id = url.searchParams.get("id");
      if (!isSnowflake(id)) return jsonError("Choose a logo emoji.");
      const response = await fetch(
        `https://cdn.discordapp.com/emojis/${id}.png?size=128`,
        { signal: AbortSignal.timeout(5000) },
      );
      return new Response(response.body, {
        status: response.status,
        headers: { "Content-Type": "image/png" },
      });
    }
    return jsonError("Method not allowed.", 405);
  }
  if (request.method !== "POST") return jsonError("Method not allowed.", 405);
  if (
    !validOrigin(request, env) ||
    !(await validCsrf(request, auth.csrf)) ||
    !request.headers.get("Content-Type")?.startsWith("application/json")
  )
    return jsonError("Invalid request origin or CSRF token.", 403);
  const payload = await input(request);
  if (url.pathname === "/api/profile-action") {
    if (
      !operator &&
      (payload.action !== "profile-save" ||
        (payload.profileId && payload.profileId !== auth.actor.id))
    )
      return jsonError("Operator access required.", 403);
    if (payload.action === "team-save" && payload.roleId) {
      const roles = await discordRequest<{ id: string; managed: boolean }[]>(
        "GET",
        `/guilds/${guildId}/roles`,
        undefined,
        env.DISCORD_BOT_TOKEN,
      );
      if (
        !roles?.some(
          (r) => r.id === payload.roleId && r.id !== guildId && !r.managed,
        )
      )
        throw new InputError("Choose a role in this server.");
    }
    return Response.json(await workshop.profileMutation(auth.actor, payload));
  }
  if (url.pathname === "/api/team-logo") {
    if (!operator) return jsonError("Operator access required.", 403);
    if (
      typeof payload.image !== "string" ||
      !/^data:image\/(png|jpeg|gif);base64,[A-Za-z\d+/]+=*$/.test(
        payload.image,
      ) ||
      payload.image.length > 350000
    )
      return jsonError("Choose a PNG, JPEG, or GIF under 256 KB.");
    const name = typeof payload.teamName === "string" ? payload.teamName : "";
    const slug = name
      .normalize("NFKD")
      .replace(/\p{Mark}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 27)
      .replace(/_+$/g, "");
    if (!slug)
      throw new InputError("Enter a team name before uploading its logo.");
    const emojiName = `team_${slug}`;
    const existing = await discordRequest<{
      items: { id: string; name: string }[];
    }>(
      "GET",
      `/applications/${env.DISCORD_APPLICATION_ID}/emojis`,
      undefined,
      env.DISCORD_BOT_TOKEN,
    );
    if (existing?.items.some((e) => e.name === emojiName))
      throw new InputError(
        "This team's emoji already exists. Select it from Logo emoji.",
      );
    const emoji = await discordRequest<{
      id: string;
      name: string;
      animated?: boolean;
    }>(
      "POST",
      `/applications/${env.DISCORD_APPLICATION_ID}/emojis`,
      {
        name: emojiName,
        image: payload.image,
      },
      env.DISCORD_BOT_TOKEN,
    );
    return Response.json({ emoji });
  }
  return jsonError("Method not allowed.", 405);
}
