import {
  forgetServers,
  guildActor,
  loginSession,
  managedServers,
  type ServerList,
  signIns,
  tooManyRequests,
  validCsrf,
  validOrigin,
} from "./auth";
import {
  type ChannelOverwrite,
  canViewChannel,
  channelPermissions,
  hasPostPermissions,
  installUrl,
} from "./channel-permissions";
import { CA_ONLY, LEAGUE_CHOOSE, LEAGUE_NOT_OFFERED } from "./copy";
import { moduleOn } from "./core/module-registry";
import {
  type LogoPorts,
  removeUploadedLogo,
  selectTeamLogo,
  teamLogoPrefix,
  uploadTeamLogo,
} from "./core/team-logos";
import { discordRequest } from "./discord";
import type { Env } from "./env";
import { HOLLOW_CATALOG } from "./hollows";
import labelIcon from "./label-icon.json";
import { type LabelHeight, type LabelVariant, labelSvg, qrSvg } from "./labels";
import { InputError } from "./model";
import { validCode } from "./profiles";
import { isSnowflake } from "./protocol";
import type { Actor } from "./settings";
import { REFUSAL_STATUS, type RefusalCode } from "./team/gameday";
import { LEAGUE_SOURCE_IDS, sourceOf } from "./team/league/sources";
import type { ChannelState } from "./team-links";
import type { Workshop } from "./workshop";

const jsonError = (error: string, status = 400) =>
  Response.json({ error }, { status });
/** Every Game Day refusal: a sentence for a person and the code a client queue branches on. */
const gamedayRefusal = (
  error: string,
  code: RefusalCode,
  field?: string,
  detail?: object,
) =>
  Response.json(
    { error, code, ...(field ? { field } : {}), ...(detail ?? {}) },
    { status: REFUSAL_STATUS[code] },
  );
/** The league logo bytes by hash, from whichever league provider holds them. */
async function leagueImage(env: Env, hash: string) {
  if (!hash) return null;
  for (const provider of LEAGUE_SOURCE_IDS) {
    const image = await env.LEAGUE_FEEDS.getByName(provider).image(hash);
    if (image) return { bytes: image.bytes, mime: image.mime as string };
  }
  return null;
}
function logoPorts(
  env: Env,
  workshop: DurableObjectStub<Workshop>,
  actor: Actor,
): LogoPorts {
  return {
    state: (teamId) => workshop.logoState(actor, teamId),
    store: (hash, bytes, mime) => workshop.logoStore(actor, hash, bytes, mime),
    image: (hash) => workshop.logoImage(actor, hash),
    leagueImage: (hash) => leagueImage(env, hash),
    used: () => workshop.logoUsed(actor),
    commit: (teamId, expect, next) =>
      workshop.logoCommit(actor, teamId, expect, next),
  };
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
        throw new InputError("That is too large.");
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
/** `/api/team/*` reads that are not for managers only. */
const DASHBOARD_FREE = [
  "/api/team/me",
  "/api/team/discipline",
  "/api/team/league",
  "/api/team/season",
];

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
    "/api/person-phone",
    "/api/sharpening-events",
    "/api/event-roster",
    "/api/profiles",
    "/api/teams",
    "/api/team/overview",
    "/api/team/overview-games",
    "/api/team/me",
    "/api/team/games",
    "/api/team/game",
    "/api/team/team",
    "/api/team/discipline",
    "/api/team/league",
    "/api/team/league-source",
    "/api/team/league-link",
    "/api/team/rink",
    "/api/team/season",
    "/api/team/players",
    "/api/team/players/join",
    "/api/team/players/join-people",
    "/api/profile-action",
    "/api/team/rules",
    "/api/team/action",
    "/api/team/upload",
    "/api/gameday/today",
    "/api/gameday/game",
    "/api/gameday/home",
    "/api/gameday/players",
    "/api/gameday/rules",
    "/api/gameday/action",
    "/api/profile-qr",
    "/api/profile-label",
    "/api/team-logo",
    "/api/emoji-image",
    "/api/logo-image",
    "/api/labels",
    "/api/label-details",
    "/api/tours",
  ];
  if (!paths.includes(url.pathname)) return null;
  const guildId =
    url.searchParams.get("guild") || request.headers.get("X-Sharpen-Guild");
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
      // Only a server the session's own list already holds may be asked, so no other id creates an object.
      const known = await signIns(env, session.key).sessionServers(
        session.key,
        "operators",
      );
      if (known.servers?.some((server) => server.id === guildId)) {
        const roster = await env.WORKSHOPS.getByName(guildId).liveRoster(
          session.id,
          url.searchParams.get("event") ?? "",
        );
        if (roster) return Response.json(roster);
      }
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
    // Any member reads their own tour progress.
    if (url.pathname === "/api/tours")
      return Response.json({
        ...(await workshop.tours(auth.actor)),
        csrf: auth.csrf,
      });
    // Any member reads the rules while Teams is on.
    if (url.pathname === "/api/team/rules") {
      const off = await workshop.teamRefusal();
      if (off) throw new InputError(off);
      const { searchParams } = url;
      const view = await workshop.teamRules(auth.actor, {
        season: searchParams.get("season") ?? undefined,
        set: searchParams.get("set") ?? undefined,
        q: searchParams.get("q") ?? undefined,
        topic: searchParams.get("topic") ?? undefined,
      });
      if ("error" in view) return jsonError(view.error, 404);
      return Response.json({ ...view, csrf: auth.csrf, guildId });
    }
    // Team games are read by Captains, Alternates and managers, with or without the operator role.
    if (url.pathname.startsWith("/api/team/")) {
      const team = url.searchParams.get("team") ?? undefined;
      const when = url.searchParams.get("when");
      const season = url.searchParams.get("season");
      const off = await workshop.teamRefusal();
      if (off) throw new InputError(off);
      // Captains and Alternates work in Discord and Game Day; these reads are the dashboard's, for managers and administrators.
      // `me` is a player's own, and discipline has no Discord or Game Day screen yet; `league` and `season` refuse non-managers inside.
      // The overview is the navigation's own read, so a Sharpener gets it too (and no Teams pages from it).
      if (
        !DASHBOARD_FREE.includes(url.pathname) &&
        !(operator && url.pathname === "/api/team/overview") &&
        !(await workshop.accessTiers(auth.actor)).manager
      )
        return jsonError("Only a manager can see this.", 403);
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
      if (url.pathname === "/api/team/discipline") {
        const view = await workshop.teamDiscipline(auth.actor, team ?? "");
        if (!view) return jsonError("Team not found.", 404);
        return Response.json({ ...view, csrf: auth.csrf, guildId });
      }
      if (url.pathname === "/api/team/players/join-people")
        return Response.json({
          people: await workshop.teamJoinPeople(),
          csrf: auth.csrf,
          guildId,
        });
      if (url.pathname === "/api/team/players/join")
        return Response.json({
          ...(await workshop.teamJoinPreview(
            url.searchParams.get("keep") ?? "",
            url.searchParams.get("drop") ?? "",
          )),
          csrf: auth.csrf,
          guildId,
        });
      if (url.pathname === "/api/team/players") {
        const view = await workshop.teamPlayers(auth.actor, {
          team: url.searchParams.get("team") ?? "",
          status: url.searchParams.get("status") ?? "",
        });
        if (!view)
          return jsonError(
            "Only a Captain, an Alternate or a manager can see players.",
            403,
          );
        return Response.json({ ...view, csrf: auth.csrf, guildId });
      }
      if (url.pathname === "/api/team/league") {
        const view = await workshop.teamLeague(auth.actor);
        if (!view) return jsonError("Only a manager can see this.", 403);
        return Response.json({
          ...view,
          timeZone: await workshop.timeZone(),
          csrf: auth.csrf,
          guildId,
        });
      }
      if (url.pathname === "/api/team/league-source") {
        const view = await workshop.teamLeagueSources(auth.actor);
        if (!view) return jsonError("Only a manager can see this.", 403);
        return Response.json({ ...view, csrf: auth.csrf });
      }
      if (url.pathname === "/api/team/rink") {
        const view = await workshop.teamRink(auth.actor, team ?? "");
        if (!view) return jsonError("Only a manager can see this.", 403);
        return Response.json({ ...view, csrf: auth.csrf, guildId });
      }
      if (url.pathname === "/api/team/season") {
        const view = await workshop.teamSeason(
          auth.actor,
          url.searchParams.get("id") ?? "",
        );
        if (view === "forbidden")
          return jsonError("Only a manager can see this.", 403);
        if (!view) return jsonError("Season not found.", 404);
        return Response.json({
          ...view,
          timeZone: await workshop.timeZone(),
          csrf: auth.csrf,
          guildId,
        });
      }
      if (url.pathname === "/api/team/me")
        return Response.json({
          ...(await workshop.teamMe(auth.actor)),
          timeZone: await workshop.timeZone(),
          guildId,
        });
      if (url.pathname === "/api/team/overview")
        return Response.json(await workshop.teamOverview(auth.actor));
      if (url.pathname === "/api/team/overview-games")
        return Response.json(await workshop.teamOverviewGames(auth.actor));
      const meta = {
        timeZone: await workshop.timeZone(),
        csrf: auth.csrf,
        guildId,
      };
      if (url.pathname === "/api/team/game")
        return Response.json({
          ...(await workshop.teamGame(
            auth.actor,
            url.searchParams.get("id") ?? "",
          )),
          ...meta,
        });
      return Response.json({
        ...(await workshop.teamGamesView(auth.actor, {
          team,
          season: season ?? undefined,
          when: when === "upcoming" || when === "past" ? when : undefined,
        })),
        ...meta,
      });
    }
    // Game Day reads: the Workshop answers only for teams the caller may open (see gamedayTeam).
    if (
      url.pathname === "/api/gameday/today" ||
      url.pathname === "/api/gameday/game"
    ) {
      const off = await workshop.teamRefusal();
      if (off) return gamedayRefusal(off, "teams-off");
      if (url.pathname === "/api/gameday/today") {
        const { view, timeZone, viewer } = await workshop.gamedayToday(
          auth.actor,
        );
        if (!view) return gamedayRefusal(`${CA_ONLY}.`, "not-captain");
        return Response.json({
          ...view,
          timeZone,
          csrf: auth.csrf,
          guildId,
          viewer,
        });
      }
      const since = Number(url.searchParams.get("since") ?? "");
      const read = await workshop.gamedayGame(
        auth.actor,
        url.searchParams.get("id") ?? "",
        url.searchParams.get("since") && Number.isInteger(since) ? since : null,
      );
      if (read.code) return gamedayRefusal(read.error, read.code);
      return Response.json({
        ...read.game,
        timeZone: await workshop.timeZone(),
        csrf: auth.csrf,
        guildId,
        viewer: read.viewer,
      });
    }
    // Game Day readers of one team, named by `?team=`. Other packages add their readers as
    // further branches here; each Workshop method opens its team through gamedayTeam.
    if (
      url.pathname === "/api/gameday/home" ||
      url.pathname === "/api/gameday/players" ||
      url.pathname === "/api/gameday/rules" ||
      url.pathname === "/api/gameday/discipline"
    ) {
      const off = await workshop.teamRefusal();
      if (off) return gamedayRefusal(off, "teams-off");
      const team = url.searchParams.get("team");
      const read =
        url.pathname === "/api/gameday/home"
          ? await workshop.gamedayHome(auth.actor, team)
          : url.pathname === "/api/gameday/discipline"
            ? await workshop.gamedayDiscipline(auth.actor, team)
            : url.pathname === "/api/gameday/rules"
              ? await workshop.gamedayRules(auth.actor, team)
              : await workshop.gamedayPlayers(auth.actor, team);
      if (read.code) return gamedayRefusal(read.error, read.code);
      return Response.json({
        ...read.view,
        timeZone: read.timeZone,
        csrf: auth.csrf,
        guildId,
        viewer: read.viewer,
      });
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
    // A manager reaches people only while Teams is on, since the phone number is a Teams field.
    const managesPeople = async () =>
      (await workshop.accessTiers(auth.actor)).manager &&
      (await workshop.teamRefusal()) === null;
    // Managers and administrators read a person's number to edit it; anyone else gets none.
    if (url.pathname === "/api/person-phone") {
      const read = await workshop.personPhone(
        auth.actor,
        url.searchParams.get("person") ?? "",
      );
      return Response.json(
        read ? { ...read, edit: true } : { phone: null, edit: false },
      );
    }
    if (url.pathname === "/api/profile") {
      // A manager opens a person by id to fill in their phone number; the server trims what they read.
      if (
        !operator &&
        (url.searchParams.get("code") ||
          (url.searchParams.get("id") &&
            url.searchParams.get("id") !== auth.actor.id &&
            !(await managesPeople())))
      )
        return jsonError("Operator access required.", 403);
      const profile = await workshop.profile(
        auth.actor,
        url.searchParams.get("id") || auth.actor.id,
        url.searchParams.get("code") || undefined,
        guildId,
      );
      // Sharpening's sections leave the profile while it is off (settings design 2.3).
      const modules = await workshop.profileModules(auth.actor);
      const sharpening = moduleOn(modules, "sharpening");
      return Response.json({
        timeZone: await workshop.timeZone(),
        profile: operator ? profile : { ...profile, codes: [] },
        events:
          operator && sharpening
            ? await workshop.sharpeningSessions(auth.actor, profile.discord_id)
            : undefined,
        equipment:
          operator && sharpening
            ? await workshop
                .equipmentDescriptor(auth.actor, guildId)
                .then(async ({ members, ...rest }) =>
                  // The other servers in the pool are a manager's to see.
                  (await workshop.accessTiers(auth.actor)).manager
                    ? { ...rest, members }
                    : rest,
                )
            : undefined,
        ...modules,
        teams: operator
          ? await workshop.teams(auth.actor)
          : await workshop.profileTeams(),
        positions:
          profile.discord_id === auth.actor.id
            ? await workshop.profilePositions(auth.actor)
            : undefined,
        discipline:
          profile.discord_id === auth.actor.id
            ? await workshop.profileDiscipline(auth.actor)
            : undefined,
        hollows: HOLLOW_CATALOG,
        csrf: auth.csrf,
        operator,
        guildId,
        server: auth.actor.server,
      });
    }
    // Team setup is manager and administrator work: a Sharpener who is not a manager has no Teams page.
    if (url.pathname === "/api/teams") {
      if (!(await workshop.accessTiers(auth.actor)).manager)
        return jsonError("Only a manager can see this.", 403);
    } else if (url.pathname === "/api/profiles") {
      // The people list is a manager's too, to open a person for their phone number.
      if (!operator && !(await managesPeople()))
        return jsonError("Operator access required.", 403);
    } else if (!operator) return jsonError("Operator access required.", 403);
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
      const [roles, appEmojis, guildEmojis, teams, links, prefix, logoState] =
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
          workshop.teamLogos(auth.actor),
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
        teamModule: logoState.on,
        logos: logoState.logos,
        leagueLogos: logoState.leagueLogos,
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
        // Reinstall for a missing Captains thread, scoped to this server.
        reinstallUrl: links.manager
          ? installUrl(env.DISCORD_APPLICATION_ID, guildId)
          : null,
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
    if (url.pathname === "/api/logo-image") {
      const state = await workshop.logoState(
        auth.actor,
        url.searchParams.get("team") ?? "",
      );
      const stored =
        url.searchParams.get("source") === "league"
          ? await leagueImage(env, state?.league ?? "")
          : await workshop.logoImage(auth.actor, state?.upload ?? "");
      if (!stored) return jsonError("Not found.", 404);
      return new Response(stored.bytes, {
        headers: {
          "Content-Type": stored.mime,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, max-age=300",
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
    return url.pathname === "/api/gameday/action"
      ? gamedayRefusal("This page is out of date.", "stale-page")
      : jsonError("This page is out of date.", 403);
  let payload: Record<string, unknown>;
  try {
    payload = await input(request);
  } catch (error) {
    if (url.pathname === "/api/gameday/action" && error instanceof InputError)
      return gamedayRefusal(error.message, "bad-input");
    throw error;
  }
  if (url.pathname === "/api/tours") {
    // Progress is only ever the caller's own.
    if (payload.discordId !== undefined && payload.discordId !== auth.actor.id)
      return jsonError("You can change only your own tours.", 403);
    const outcome = await workshop.submitTour(auth.actor, payload);
    if ("error" in outcome) throw new InputError(outcome.error);
    return Response.json(outcome.result);
  }
  if (url.pathname === "/api/team/upload") {
    const outcome = await workshop.teamUpload(auth.actor, payload);
    if ("error" in outcome) throw new InputError(outcome.error, outcome.field);
    return Response.json(outcome.result);
  }
  if (url.pathname === "/api/team/league-source") {
    // A source that takes a link on any host arrives with its own reviewed package: not through this route.
    const wanted = sourceOf(String(payload.source ?? ""));
    if (wanted && "perLink" in wanted.hosts)
      throw new InputError(LEAGUE_CHOOSE);
    const outcome = await workshop.teamLeagueSourceSet(auth.actor, payload);
    if ("error" in outcome) throw new InputError(outcome.error);
    return Response.json(outcome.result);
  }
  if (url.pathname === "/api/team/league-link") {
    const outcome =
      payload.zone === undefined
        ? await workshop.teamLeagueLinkSet(auth.actor, payload)
        : await workshop.teamLeagueZoneSet(auth.actor, payload);
    if ("error" in outcome) throw new InputError(outcome.error);
    return Response.json(outcome.result);
  }
  if (url.pathname === "/api/team/rink") {
    const outcome = await workshop.teamRinkSet(auth.actor, payload);
    if ("error" in outcome) throw new InputError(outcome.error);
    return Response.json(outcome.result);
  }
  if (url.pathname === "/api/gameday/action") {
    const outcome = await workshop.submitGameday(auth.actor, payload);
    if ("error" in outcome)
      return gamedayRefusal(
        outcome.error,
        outcome.code,
        outcome.field,
        outcome.detail,
      );
    return Response.json(outcome.result);
  }
  if (url.pathname === "/api/team/action") {
    const off = await workshop.teamRefusal();
    if (off) throw new InputError(off);
    const outcome = await workshop.submitTeam(auth.actor, payload);
    if ("error" in outcome) throw new InputError(outcome.error, outcome.field);
    return Response.json(outcome.result);
  }
  if (url.pathname === "/api/profile-action") {
    if (payload.action === "phone-save") {
      const outcome = await workshop.savePlayerPhone(auth.actor, {
        requestId: String(payload.requestId ?? ""),
        personId: String(payload.personId ?? ""),
        phone: String(payload.phone ?? ""),
      });
      if ("error" in outcome) throw new InputError(outcome.error);
      return Response.json(outcome.result);
    }
    // Managers own team setup and links, so they need no operator role for them.
    const linking = /^team-(link|suggestion|logo|save|delete)/.test(
      String(payload.action),
    );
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
    if (action === "team-logo-retry") {
      if (!operator && !(await workshop.accessTiers(auth.actor)).manager)
        return jsonError("Operator access required.", 403);
      await workshop.logoRetry(auth.actor, String(payload.teamId ?? ""));
      return Response.json({ ok: true });
    }
    if (action === "team-logo-source" || action === "team-logo-remove") {
      if (!operator && !(await workshop.accessTiers(auth.actor)).manager)
        return jsonError("Operator access required.", 403);
      const team = (await workshop.teams(auth.actor)).find(
        (item) => item.id === payload.teamId,
      );
      if (!team) throw new InputError("Team not found.");
      if (
        action === "team-logo-source" &&
        payload.source === "league" &&
        !(await workshop.leagueLogoOffered(auth.actor, team.id))
      )
        throw new InputError(LEAGUE_NOT_OFFERED);
      const ports = logoPorts(env, workshop, auth.actor);
      const logo =
        action === "team-logo-remove"
          ? await removeUploadedLogo(env, guildId, ports, team.id, team.name)
          : await selectTeamLogo(
              env,
              guildId,
              ports,
              team.id,
              team.name,
              payload.source === "league" ? "league" : "upload",
            );
      return Response.json({ logo });
    }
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
    // An accepted team channel must be one of this server's channels.
    if (action === "team-suggestions-accept") {
      delete payload.ownChannels;
      const items = Array.isArray(payload.items) ? payload.items : [];
      if (items.some((item) => item?.kind === "team-channel")) {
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
        payload.ownChannels = channels.map((channel) => channel.id);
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
    if (!operator && !(await workshop.accessTiers(auth.actor)).manager)
      return jsonError("Operator access required.", 403);
    const teamId =
      typeof payload.teamId === "string" ? payload.teamId : undefined;
    const name = typeof payload.teamName === "string" ? payload.teamName : "";
    const { emoji, hash } = await uploadTeamLogo(
      env,
      guildId,
      logoPorts(env, workshop, auth.actor),
      teamId,
      name,
      payload.image as string,
    );
    return Response.json({ emoji, hash });
  }
  return jsonError("Method not allowed.", 405);
}
