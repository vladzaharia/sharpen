import {
  forgetServers,
  guildActor,
  hex,
  loginSession,
  managedServers,
  type ServerList,
  tooManyRequests,
  validCsrf,
  validOrigin,
} from "./auth";
import {
  type ChannelOverwrite,
  canViewChannel,
  channelPermissions,
  hasPostPermissions,
} from "./channel-permissions";
import { DiscordError, discordRequest } from "./discord";
import type { Env } from "./env";
import { HOLLOW_CATALOG } from "./hollows";
import labelIcon from "./label-icon.json";
import { type LabelHeight, type LabelVariant, labelSvg, qrSvg } from "./labels";
import { InputError } from "./model";
import { validCode } from "./profiles";
import { isSnowflake } from "./protocol";
import type { ChannelState } from "./team-links";

const jsonError = (error: string, status = 400) =>
  Response.json({ error }, { status });
// Application emojis are shared by every server, so team logos carry a server
// tag that scopes listing and the per-server cap.
const TEAM_LOGOS_PER_SERVER = 25;
// The application holds 2000 emojis: 261 built in, up to 1689 team logos, and 50 spare.
const TEAM_LOGO_BUDGET = 2000 - 261 - 50;
const TEAM_LOGO_NAME = /^t[a-f\d]{10}_/;
async function teamLogoPrefix(guildId: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(guildId),
  );
  return `t${hex(new Uint8Array(digest, 0, 5))}_`;
}
type GuildRole = {
  id: string;
  name: string;
  managed: boolean;
  permissions: string;
  color: number;
};
type GuildChannel = {
  id: string;
  name: string;
  type: number;
  permission_overwrites?: ChannelOverwrite[];
};
const VIEW_CHANNEL = 1n << 10n;

/** Text channels with what the bot can do in each and who can see it. */
async function readChannels(env: Env, guildId: string, roles: GuildRole[]) {
  const botId = env.DISCORD_APPLICATION_ID;
  const [member, channels] = await Promise.all([
    discordRequest<{ roles: string[] }>(
      "GET",
      `/guilds/${guildId}/members/${botId}`,
      undefined,
      env.DISCORD_BOT_TOKEN,
    ),
    discordRequest<GuildChannel[]>(
      "GET",
      `/guilds/${guildId}/channels`,
      undefined,
      env.DISCORD_BOT_TOKEN,
    ),
  ]);
  return (channels ?? [])
    .filter((channel) => channel.type === 0)
    .map((channel) => {
      const overwrites = channel.permission_overwrites ?? [];
      const bot = channelPermissions(
        guildId,
        botId,
        member?.roles ?? [],
        roles,
        overwrites,
      );
      const everyone = canViewChannel(
        channelPermissions(guildId, "0", [], roles, overwrites),
      );
      const state: ChannelState = !hasPostPermissions(bot)
        ? "no-access"
        : everyone
          ? "public"
          : "ok";
      return {
        id: channel.id,
        name: channel.name,
        state,
        // Roles an overwrite lets see a channel everyone cannot see.
        viewRoleIds: everyone
          ? []
          : overwrites
              .filter(
                (o) =>
                  o.type === 0 &&
                  o.id !== guildId &&
                  (BigInt(o.allow) & VIEW_CHANNEL) === VIEW_CHANNEL,
              )
              .map((o) => o.id),
      };
    });
}

async function input(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new InputError("Couldn’t read that. Try again.");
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
    throw new InputError("Couldn’t read that. Try again.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new InputError("Couldn’t read that. Try again.");
  return data as Record<string, unknown>;
}
export async function profileRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (request.method === "GET") {
    if (url.pathname === "/api/label") {
      const code = (url.searchParams.get("code") ?? "").toUpperCase();
      if (!validCode(code)) return jsonError("That label code isn’t valid.");
      const guildId =
        await env.WORKSHOPS.getByName("label-directory").resolveLabel(code);
      return guildId
        ? Response.json({ guildId })
        : jsonError("QR code not found.", 404);
    }
  }
  if (url.pathname === "/api/profile-servers" && request.method === "GET") {
    let servers: ServerList | null;
    try {
      const session = await loginSession(request, env);
      if (!session) return jsonError("Sign in with Discord.", 401);
      servers = await managedServers(session, env, true);
    } catch {
      return jsonError("Unable to verify current Discord membership.", 503);
    }
    return servers ? Response.json({ servers }) : tooManyRequests();
  }
  const paths = [
    "/api/profile",
    "/api/sharpening-events",
    "/api/event-roster",
    "/api/profiles",
    "/api/teams",
    "/api/team/overview",
    "/api/team/games",
    "/api/team/game",
    "/api/team/team",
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
  // The live roster poll skips the Discord membership check while the
  // Workshop remembers a recent one; otherwise it falls through to the full path.
  if (
    request.method === "GET" &&
    url.pathname === "/api/event-roster" &&
    url.searchParams.get("live")
  ) {
    try {
      const session = await loginSession(request, env);
      if (!session) return jsonError("Sign in with Discord.", 401);
      const roster = await env.WORKSHOPS.getByName(guildId).liveRoster(
        session.id,
        url.searchParams.get("event") ?? "",
      );
      if (roster) return Response.json(roster);
    } catch {
      // The full request below reports the failure.
    }
  }
  let auth: {
    actor: NonNullable<Awaited<ReturnType<typeof guildActor>>>;
    csrf: string;
    guildId: string;
  };
  try {
    const session = await loginSession(request, env);
    if (!session) return jsonError("Sign in with Discord.", 401);
    const actor = await guildActor(session, guildId, env);
    if (!actor) {
      await forgetServers(session, env);
      return jsonError("Discord server access required.", 403);
    }
    auth = { actor, csrf: session.csrf, guildId };
  } catch {
    return jsonError("Unable to verify Discord membership.", 503);
  }
  const workshop = env.WORKSHOPS.getByName(guildId);
  const operator = await workshop.authorized(auth.actor);
  await workshop.bootstrap(guildId);
  if (request.method === "GET") {
    // Team games are read by Captains, Alternates and managers, with or without the operator role.
    if (url.pathname.startsWith("/api/team/")) {
      const team = url.searchParams.get("team") ?? undefined;
      const when = url.searchParams.get("when");
      const season = url.searchParams.get("season");
      // A team's C/A open its page without the operator role; the Workshop decides who may see which team.
      if (url.pathname === "/api/team/team") {
        const page = await workshop.teamPage(
          auth.actor,
          url.searchParams.get("id") ?? "",
        );
        if (!page) return jsonError("Team not found.", 404);
        return Response.json({
          ...page,
          timeZone: await workshop.timeZone(),
          csrf: auth.csrf,
          guildId,
        });
      }
      if (url.pathname === "/api/team/overview")
        return Response.json(await workshop.teamOverview(auth.actor));
      if (url.pathname === "/api/team/game")
        return Response.json(
          await workshop.teamGame(auth.actor, url.searchParams.get("id") ?? ""),
        );
      return Response.json(
        await workshop.teamGames(auth.actor, {
          team,
          season: season ?? undefined,
          when: when === "upcoming" || when === "past" ? when : undefined,
        }),
      );
    }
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
        server: auth.actor.server,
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
        timeZone: await workshop.timeZone(),
        profile: operator ? profile : { ...profile, codes: [] },
        events: operator
          ? await workshop.sharpeningSessions(auth.actor, profile.discord_id)
          : undefined,
        equipment: operator
          ? await workshop.equipmentDescriptor(auth.actor, guildId)
          : undefined,
        teams: operator
          ? await workshop.teams(auth.actor)
          : await workshop.profileTeams(),
        positions:
          profile.discord_id === auth.actor.id
            ? await workshop.profilePositions(auth.actor)
            : undefined,
        hollows: HOLLOW_CATALOG,
        csrf: auth.csrf,
        operator,
        guildId,
        server: auth.actor.server,
      });
    }
    // Managers own team links, so the Teams page opens for them without the operator role.
    if (
      !operator &&
      !(
        url.pathname === "/api/teams" &&
        (await workshop.accessTiers(auth.actor)).manager
      )
    )
      return jsonError("Operator access required.", 403);
    if (url.pathname === "/api/event-roster")
      return Response.json(
        await workshop.eventRoster(
          auth.actor,
          url.searchParams.get("event") ?? "",
        ),
      );
    if (url.pathname === "/api/sharpening-events")
      return Response.json({
        operatorId: auth.actor.id,
        timeZone: await workshop.timeZone(),
        events: await workshop.sharpeningSessions(auth.actor),
      });
    if (url.pathname === "/api/labels")
      return Response.json({
        timeZone: await workshop.timeZone(),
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
        timeZone: await workshop.timeZone(),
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
      const [roles, appEmojis, guildEmojis, teams, links, prefix] =
        await Promise.all([
          discordRequest<GuildRole[]>(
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
          workshop.teams(auth.actor),
          workshop.teamLinks(auth.actor),
          teamLogoPrefix(guildId),
        ]);
      const guildRoles = roles ?? [];
      // A failed channel read leaves the page usable; the link dialog says so.
      // Only a manager links teams, so only a manager sees channel names, which include private ones.
      const channels = links.manager
        ? await readChannels(env, guildId, guildRoles).catch(() => null)
        : [];
      // Untagged logos from before the server tag stay visible where a team uses them.
      const logos = new Set(teams.map((team) => team.logo_emoji_id));
      return Response.json({
        teams,
        ...links,
        suggestions: links.manager ? links.suggestions : [],
        roles: guildRoles
          .filter((r) => !r.managed && r.id !== guildId)
          .map((r) => ({
            id: r.id,
            name: r.name,
            color: r.color ? `#${r.color.toString(16).padStart(6, "0")}` : null,
          })),
        // The roles the guild no longer has, so a stored link to one shows as deleted.
        guildRoleIds: guildRoles.map((r) => r.id),
        channels,
        emojis: [
          ...(appEmojis?.items ?? []).filter(
            (emoji) => emoji.name.startsWith(prefix) || logos.has(emoji.id),
          ),
          ...(guildEmojis ?? []),
        ],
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
          url.searchParams.get("theme") === "light" ? "light" : "dark",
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
    return jsonError("This page is out of date.", 403);
  const payload = await input(request);
  if (url.pathname === "/api/profile-action") {
    const linking = /^team-(link|suggestion)/.test(String(payload.action));
    if (
      !operator &&
      !(linking && (await workshop.accessTiers(auth.actor)).manager) &&
      ((payload.action !== "profile-save" &&
        payload.action !== "profile-preference" &&
        payload.action !== "positions-save") ||
        (payload.profileId && payload.profileId !== auth.actor.id))
    )
      return jsonError("Operator access required.", 403);
    // A player sets only their preference: a sharpener records the physical cut.
    if (!operator) {
      delete payload.currentHollow;
      delete payload.currentHollowConfirmed;
    }
    const action = String(payload.action);
    if (action === "team-link-roles") {
      const wanted = Array.isArray(payload.roleIds) ? payload.roleIds : [];
      const roles = await discordRequest<GuildRole[]>(
        "GET",
        `/guilds/${guildId}/roles`,
        undefined,
        env.DISCORD_BOT_TOKEN,
      );
      if (
        wanted.some(
          (id) =>
            !roles?.some((r) => r.id === id && r.id !== guildId && !r.managed),
        )
      )
        throw new InputError("Choose a role in this server.");
    }
    if (action === "team-link-channel" || action === "team-link-check") {
      let channelId = payload.channelId ? String(payload.channelId) : null;
      if (action === "team-link-check")
        channelId =
          (await workshop.teamLinks(auth.actor)).links.find(
            (link) => link.id === payload.teamId,
          )?.channelId ?? null;
      delete payload.channelState;
      if (channelId) {
        const roles = await discordRequest<GuildRole[]>(
          "GET",
          `/guilds/${guildId}/roles`,
          undefined,
          env.DISCORD_BOT_TOKEN,
        );
        const channels = await readChannels(env, guildId, roles ?? []).catch(
          () => {
            throw new InputError("Couldn’t check that channel. Try again.");
          },
        );
        const found = channels.find((channel) => channel.id === channelId);
        if (!found && action === "team-link-channel")
          throw new InputError("Choose a channel in this server.");
        payload.channelState = found?.state ?? "missing";
      }
    }
    const outcome = await workshop.submitProfile(auth.actor, payload);
    if ("error" in outcome) throw new InputError(outcome.error);
    const result = outcome.result;
    if (payload.action === "profile-hollows")
      return Response.json({
        ...result,
        profile: await workshop.profile(
          auth.actor,
          String(payload.profileId || auth.actor.id),
        ),
      });
    return Response.json(result);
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
      .slice(0, 11)
      .replace(/_+$/g, "");
    if (!slug)
      throw new InputError("Enter a team name before uploading its logo.");
    // Discord cannot replace an emoji image in place. A content-derived name
    // keeps previous references valid and reuses the image on upload retries.
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(payload.image),
    );
    const prefix = await teamLogoPrefix(guildId);
    const emojiName = `${prefix}${slug}_${hex(new Uint8Array(digest, 0, 4))}`;
    const existing = await discordRequest<{
      items: { id: string; name: string }[];
    }>(
      "GET",
      `/applications/${env.DISCORD_APPLICATION_ID}/emojis`,
      undefined,
      env.DISCORD_BOT_TOKEN,
    );
    const uploaded = existing?.items.find((item) => item.name === emojiName);
    if (uploaded) return Response.json({ emoji: uploaded });
    const items = existing?.items ?? [];
    const tagged = items.filter((item) => item.name.startsWith(prefix));
    const excess = tagged.length - TEAM_LOGOS_PER_SERVER + 1;
    if (excess > 0) {
      // Reclaim the oldest logos no team uses. The hour's grace keeps a logo
      // uploaded for a team that is still being saved.
      const used = new Set(
        (await workshop.teams(auth.actor)).map((team) => team.logo_emoji_id),
      );
      const cutoff = BigInt(Date.now() - 3_600_000 - 1_420_070_400_000) << 22n;
      const stale = tagged
        .filter((item) => !used.has(item.id) && BigInt(item.id) < cutoff)
        .sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))
        .slice(0, excess);
      if (stale.length < excess)
        throw new InputError("This server has reached its team logo limit.");
      for (const item of stale)
        await discordRequest(
          "DELETE",
          `/applications/${env.DISCORD_APPLICATION_ID}/emojis/${item.id}`,
          undefined,
          env.DISCORD_BOT_TOKEN,
        ).catch((error: unknown) => {
          if (!(error instanceof DiscordError && error.status === 404))
            throw error;
        });
    } else if (
      items.filter((item) => TEAM_LOGO_NAME.test(item.name)).length >=
      TEAM_LOGO_BUDGET
    )
      throw new InputError("Team logo uploads are unavailable right now.");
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
