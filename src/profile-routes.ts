import {
  accessUnavailable,
  apiSession,
  authenticate,
  chargeReads,
  forgetServers,
  GUILD_CHOICE_UNITS,
  loginSession,
  managedServers,
  requestedGuild,
  type ServerList,
  signIns,
  TEAM_LIST_UNITS,
  tooManyRequests,
  validJsonWrite,
} from "./auth";
import {
  allowUrl,
  channelPermissions,
  channelReaders,
  type GuildLists,
  hasForumPermissions,
  hasPostPermissions,
  installUrl,
  roleFits,
  silentRoles,
} from "./channel-permissions";
import {
  CA_ONLY,
  EDITOR_REFUSED,
  LEAGUE_CHOOSE,
  LEAGUE_NOT_OFFERED,
} from "./copy";
import { moduleOn } from "./core/module-registry";
import {
  type LogoPorts,
  removeUploadedLogo,
  selectTeamLogo,
  teamLogoPrefix,
  uploadTeamLogo,
} from "./core/team-logos";
import { DiscordError, discordRead, discordRequest } from "./discord";
import type { Env } from "./env";
import { HOLLOW_CATALOG } from "./hollows";
import labelIcon from "./label-icon.json";
import { type LabelHeight, type LabelVariant, labelSvg, qrSvg } from "./labels";
import { InputError } from "./model";
import { validCode } from "./profiles";
import { isSnowflake } from "./protocol";
import { jsonObject } from "./request-body";
import { sessionWorkshop } from "./review/access";
import type { Actor } from "./settings";
import { downloadFilm } from "./team/film-import";
import { REFUSAL_STATUS, type RefusalCode } from "./team/gameday";
import { LEAGUE_SOURCE_IDS, sourceOf } from "./team/league/sources";
import { FORUM } from "./team/ticket/room";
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
    reserve: () => workshop.logoReserve(actor),
    release: (id, created) => workshop.logoRelease(id, created),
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
type Emoji = { id: string; name: string; animated?: boolean };

/** Emojis are choices in one form: while Discord will not list them, the page opens without. */
const readEmojis = <List>(env: Env, path: string) =>
  discordRead<List>(path, env.DISCORD_BOT_TOKEN).catch((error: unknown) => {
    const status = error instanceof DiscordError ? error.status : 0;
    console.warn(JSON.stringify({ event: "emoji_list_refused", status }));
    return null;
  });

/** Text channels with what the bot can do in each and who can see it. */
async function readChannels(
  env: Env,
  guildId: string,
  roles: Pick<GuildRole, "id" | "permissions">[],
  listed?: GuildLists["channels"],
) {
  const botId = env.DISCORD_APPLICATION_ID;
  const [member, channels] = await Promise.all([
    discordRequest<{ roles: string[] }>(
      "GET",
      `/guilds/${guildId}/members/${botId}`,
      undefined,
      env.DISCORD_BOT_TOKEN,
    ),
    listed ??
      discordRequest<GuildLists["channels"]>(
        "GET",
        `/guilds/${guildId}/channels`,
        undefined,
        env.DISCORD_BOT_TOKEN,
      ),
  ]);
  return (channels ?? [])
    .filter((channel) => channel.type === 0 || channel.type === FORUM)
    .map((channel) => {
      const overwrites = channel.permission_overwrites ?? [];
      const bot = channelPermissions(
        guildId,
        botId,
        member?.roles ?? [],
        roles,
        overwrites,
      );
      const readers = channelReaders(guildId, roles, overwrites);
      const forum = channel.type === FORUM;
      const state: ChannelState = !(
        forum ? hasForumPermissions : hasPostPermissions
      )(bot)
        ? "no-access"
        : readers.everyone
          ? "public"
          : "ok";
      return {
        id: channel.id,
        name: channel.name,
        state,
        ...(forum && { forum }),
        // Roles an overwrite lets see a channel everyone cannot see.
        viewRoleIds: readers.roleIds,
      };
    });
}

/** `/api/team/*` reads that are not for managers only. */
const DASHBOARD_FREE = [
  "/api/team/me",
  "/api/team/discipline",
  "/api/team/league",
  "/api/team/season",
];

const GAMEDAY_TEAM_READS = new Set([
  "/api/gameday/home",
  "/api/gameday/calendar",
  "/api/gameday/players",
  "/api/gameday/rules",
  "/api/gameday/discipline",
]);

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
        : jsonError("Label not found.", 404);
    }
  }
  if (url.pathname === "/api/profile-servers" && request.method === "GET") {
    let servers: ServerList | null;
    const paused: string[] = [];
    const session = await apiSession(request, env);
    if (session instanceof Response) return session;
    try {
      if (url.searchParams.get("refresh") === "1")
        await forgetServers(session, env);
      servers = await managedServers(session, env, true, undefined, (id) =>
        paused.push(id),
      );
    } catch {
      return accessUnavailable("servers");
    }
    return servers
      ? Response.json({
          servers,
          ...(paused.length && { paused }),
          installUrl: installUrl(env.DISCORD_APPLICATION_ID),
        })
      : tooManyRequests();
  }
  const paths = [
    "/api/profile",
    "/api/person-phone",
    "/api/sharpening-events",
    "/api/sharpening-counts",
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
    "/api/team/suspensions",
    "/api/team/league",
    "/api/team/league-source",
    "/api/team/league-link",
    "/api/team/rink",
    "/api/team/season",
    "/api/team/players",
    "/api/team/players/join",
    "/api/team/players/join-people",
    "/api/people",
    "/api/people/person",
    "/api/people/matches",
    "/api/profile-action",
    "/api/team/rules",
    "/api/team/rules/search",
    "/api/team/action",
    "/api/team/upload",
    "/api/gameday/today",
    "/api/gameday/game",
    ...GAMEDAY_TEAM_READS,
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
  // The live roster poll skips the Discord membership check while the
  // Workshop remembers a recent one; otherwise it falls through to the full path.
  if (
    request.method === "GET" &&
    url.pathname === "/api/event-roster" &&
    url.searchParams.get("live")
  ) {
    const guildId = requestedGuild(request, url);
    if (!isSnowflake(guildId)) return jsonError("Choose a Discord server.");
    try {
      const session = await loginSession(request, env);
      if (!session) return jsonError("Sign in with Discord.", 401);
      // Only a server the session's own list already holds may be asked, so no other id creates an object.
      const known = await signIns(env, session.key).sessionServers(
        session.key,
        "operators",
      );
      if (known?.servers.some((server) => server.id === guildId)) {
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
  const auth = await authenticate(request, env, url, false, () =>
    url.pathname === "/api/gameday/action"
      ? gamedayRefusal("This page is out of date.", "stale-page")
      : jsonError("This page is out of date.", 403),
  );
  if (auth instanceof Response) return auth;
  const { guildId } = auth;
  const workshop = sessionWorkshop(env, auth.session, guildId);
  const operator = await workshop.authorized(auth.actor);
  await workshop.bootstrap(guildId);
  if (request.method === "GET") {
    // Any member reads their own tour progress.
    if (url.pathname === "/api/tours")
      return Response.json({
        ...(await workshop.tours(auth.actor, undefined, {
          surface: url.searchParams.get("surface") ?? undefined,
          team: url.searchParams.get("team") ?? undefined,
          game: url.searchParams.get("game") ?? undefined,
        })),
        csrf: auth.csrf,
      });
    if (url.pathname.startsWith("/api/people")) {
      const refused = () => jsonError("Only a manager can see this.", 403);
      const page = { csrf: auth.csrf, guildId };
      if (url.pathname === "/api/people/matches") {
        const matches = await workshop.peopleMatches(auth.actor);
        return matches ? Response.json({ ...matches, ...page }) : refused();
      }
      if (url.pathname === "/api/people/person") {
        const found = await workshop.peoplePerson(
          auth.actor,
          url.searchParams.get("ref") ?? "",
        );
        if ("refused" in found)
          return found.refused === 403
            ? refused()
            : jsonError("Person not found.", 404);
        return Response.json({ ...found, ...page });
      }
      const list = await workshop.peopleList(
        auth.actor,
        Object.fromEntries(url.searchParams),
      );
      return list ? Response.json({ ...list, ...page }) : refused();
    }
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
      // Front Office reads generally require a manager. The Workshop scopes me to the player,
      // checks team leadership for discipline and checks management for league and season.
      // Rally has a separate team-scoped read for open suspensions.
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
      if (url.pathname === "/api/team/suspensions") {
        const page = await workshop.teamSuspensions(auth.actor);
        if (!page) return jsonError("Only a manager can see this.", 403);
        return Response.json({ ...page, guildId });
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
          calendar:
            url.searchParams.get("calendar") === "1"
              ? {
                  page: Number(url.searchParams.get("page")),
                  q: url.searchParams.get("q") ?? "",
                  goalie: url.searchParams.get("goalie") === "none",
                }
              : undefined,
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
        url.searchParams.get("audience") ?? undefined,
      );
      if (read.code) return gamedayRefusal(read.error, read.code);
      if (url.searchParams.get("film") === "skyblue") {
        const game = read.game;
        if (
          !game ||
          !("film" in game) ||
          !game.film ||
          game.kind !== "scrimmage" ||
          game.startsAt > game.now
        )
          return gamedayRefusal(
            "Choose a past scrimmage with game film.",
            "bad-input",
          );
        try {
          return Response.json(
            { reports: await downloadFilm(game.date) },
            { headers: { "Cache-Control": "private, no-store" } },
          );
        } catch {
          return gamedayRefusal(
            "Couldn’t read the report for this date.",
            "bad-input",
          );
        }
      }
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
    if (GAMEDAY_TEAM_READS.has(url.pathname)) {
      const off = await workshop.teamRefusal();
      if (off) return gamedayRefusal(off, "teams-off");
      const team = url.searchParams.get("team");
      const single = (key: string) => {
        const values = url.searchParams.getAll(key);
        return values.length > 1 ? "" : values[0];
      };
      const read =
        url.pathname === "/api/gameday/calendar"
          ? await workshop.gamedayCalendar(auth.actor, {
              team: single("team"),
              from: single("from"),
              to: single("to"),
            })
          : url.pathname === "/api/gameday/home"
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
      return jsonError("Staff access required.", 403);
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
        read ? { ...read, edit: !read.refused } : { phone: null, edit: false },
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
        return jsonError("Staff access required.", 403);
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
                .equipmentDescriptor(
                  auth.actor,
                  guildId,
                  Boolean(url.searchParams.get("id")),
                )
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
        now: Math.floor(Date.now() / 1000),
        hollows: HOLLOW_CATALOG,
        csrf: auth.csrf,
        guildId,
        server: auth.actor.server,
      });
    }
    // Team setup is manager and administrator work: a Sharpener who is not a manager has no Teams page.
    if (
      ["/api/teams", "/api/logo-image", "/api/emoji-image"].includes(
        url.pathname,
      )
    ) {
      if (!(await workshop.accessTiers(auth.actor)).manager)
        return jsonError("Only a manager can see this.", 403);
    } else if (url.pathname === "/api/profiles") {
      // The people list is a manager's too, to open a person for their phone number.
      if (!operator && !(await managesPeople()))
        return jsonError("Staff access required.", 403);
    } else if (!operator) return jsonError("Staff access required.", 403);
    if (url.pathname === "/api/event-roster")
      return Response.json(
        await workshop.eventRoster(
          auth.actor,
          url.searchParams.get("event") ?? "",
        ),
      );
    if (url.pathname === "/api/sharpening-counts")
      return Response.json(
        await workshop.sharpeningCounts(
          auth.actor,
          requestedGuild(request, url) ?? undefined,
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
    if (url.pathname === "/api/profiles") {
      const query = url.searchParams.get("q") ?? "";
      const offset = Number(url.searchParams.get("offset") || 0);
      const page =
        url.searchParams.get("registered") === "1"
          ? await workshop.registeredDirectory(auth.actor, query, offset)
          : await workshop.profileDirectory(
              auth.actor,
              query,
              offset,
              url.searchParams.get("number") ?? undefined,
            );
      if (!page) return jsonError("Staff access required.", 403);
      return Response.json({
        timeZone: await workshop.timeZone(),
        ...page,
        hollows: HOLLOW_CATALOG,
        csrf: auth.csrf,
        guildId,
      });
    }
    if (url.pathname === "/api/teams") {
      // A pending logo needs no Discord role, channel or emoji list refresh.
      if (url.searchParams.get("logos") === "1") {
        const { logos, leagueLogos } = await workshop.teamLogos(auth.actor);
        return Response.json({ logos, leagueLogos });
      }
      await chargeReads(env, auth.session, TEAM_LIST_UNITS);
      const [
        lists,
        appEmojis,
        guildEmojis,
        teams,
        links,
        prefix,
        logoState,
        facts,
      ] = await Promise.all([
        workshop.guildLists(guildId, url.searchParams.get("fresh") === "1"),
        readEmojis<{ items: Emoji[] }>(
          env,
          `/applications/${env.DISCORD_APPLICATION_ID}/emojis`,
        ),
        readEmojis<Emoji[]>(env, `/guilds/${guildId}/emojis`),
        workshop.teams(auth.actor),
        workshop.teamLinks(auth.actor),
        teamLogoPrefix(guildId),
        workshop.teamLogos(auth.actor),
        workshop.teamFacts(auth.actor),
      ]);
      const { roles: guildRoles, channels: listed } = lists;
      if (!guildRoles) return accessUnavailable("lists");
      // A failed channel read leaves the page usable; the link dialog says so.
      // Only a manager links teams, so only a manager sees channel names, which include private ones.
      if (links.manager)
        await chargeReads(env, auth.session, GUILD_CHOICE_UNITS);
      const channels = links.manager
        ? listed &&
          (await readChannels(env, guildId, guildRoles, listed).catch(
            () => null,
          ))
        : [];
      // Untagged logos from before the server tag stay visible where a team uses them.
      const logos = new Set(teams.map((team) => team.logo_emoji_id));
      const { rights, ...linked } = links;
      const silent = new Set(
        silentRoles(guildRoles, guildId, env.DISCORD_APPLICATION_ID),
      );
      return Response.json({
        teams,
        teamModule: logoState.on,
        logos: logoState.logos,
        leagueLogos: logoState.leagueLogos,
        leagueOptions: logoState.leagueOptions,
        ...linked,
        ...facts,
        suggestions: links.manager ? links.suggestions : [],
        roles: guildRoles
          .filter((r) => roleFits(r, guildId))
          .map((r) => ({
            id: r.id,
            name: r.name,
            color: r.color ? `#${r.color.toString(16).padStart(6, "0")}` : null,
            rings: !silent.has(r.id),
          })),
        // The roles the guild no longer has, so a stored link to one shows as deleted.
        guildRoleIds: guildRoles.map((r) => r.id),
        channels,
        // Reinstall for a missing Captains thread, scoped to this server.
        reinstallUrl:
          links.manager && rights
            ? allowUrl(env.DISCORD_APPLICATION_ID, guildId, guildRoles, rights)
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
      const { profile, label, revision } = await workshop.labelDetails(
        auth.actor,
        code,
      );
      const expected = request.headers.get("If-Match");
      if (
        url.pathname === "/api/profile-label" &&
        expected !== null &&
        expected !== `"${revision}"`
      )
        return jsonError("This label changed. Refresh the label.", 412);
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
  if (!(await validJsonWrite(request, env, auth.csrf)))
    return url.pathname === "/api/gameday/action"
      ? gamedayRefusal("This page is out of date.", "stale-page")
      : jsonError("This page is out of date.", 403);
  let payload: Record<string, unknown>;
  try {
    payload = await jsonObject(request, 400000);
  } catch (error) {
    if (url.pathname === "/api/gameday/action" && error instanceof InputError)
      return gamedayRefusal(error.message, "bad-input");
    throw error;
  }
  // A POST, so the typed words stay out of addresses and histories.
  if (url.pathname === "/api/team/rules/search") {
    const { q, topic } = payload;
    if (typeof q !== "string" || !q.trim() || q.length > 100)
      return jsonError("Check the search.", 400);
    const found = await workshop.askRules(
      auth.actor,
      q,
      typeof topic === "string" ? topic : undefined,
    );
    if ("error" in found) throw new InputError(found.error as string);
    // A refusal: the page shows the server's words.
    if ("limited" in found) return jsonError(found.limited as string, 429);
    // Not a refusal: the page says it failed and offers to try again.
    if ("failed" in found) return jsonError(found.failed as string, 503);
    return Response.json(found);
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
  if (
    (url.pathname === "/api/team-logo" ||
      (url.pathname === "/api/profile-action" &&
        String(payload.action).startsWith("team-logo-"))) &&
    !(await workshop.accessTiers(auth.actor)).manager
  )
    return jsonError(EDITOR_REFUSED.manager, 403);
  if (url.pathname === "/api/profile-action") {
    if (payload.action === "phone-save") {
      // Only an explicit empty string requests a clear.
      if (
        typeof payload.phone !== "string" ||
        (payload.phone && !payload.phone.trim())
      )
        throw new InputError("Enter a valid phone number.");
      const outcome = await workshop.savePlayerPhone(auth.actor, {
        requestId:
          typeof payload.requestId === "string" ? payload.requestId : "",
        personId: typeof payload.personId === "string" ? payload.personId : "",
        phone: payload.phone,
      });
      if ("error" in outcome) throw new InputError(outcome.error);
      return Response.json(outcome.result);
    }
    // Managers own team setup and links, so they need no operator role for them.
    const linking = /^team-(link|suggestion|logo|save|delete)/.test(
      String(payload.action),
    );
    // They may also cancel a player's reservation.
    const managing = linking || payload.action === "reservation-cancel";
    if (
      !operator &&
      !(managing && (await workshop.accessTiers(auth.actor)).manager) &&
      ((payload.action !== "profile-save" &&
        payload.action !== "profile-preference" &&
        payload.action !== "positions-save") ||
        (payload.profileId && payload.profileId !== auth.actor.id))
    )
      return jsonError("Staff access required.", 403);
    // A player sets only their preference: a sharpener records the physical cut.
    if (!operator) {
      delete payload.currentHollow;
      delete payload.currentHollowConfirmed;
    }
    const action = String(payload.action);
    if (action === "team-logo-retry") {
      await workshop.logoRetry(auth.actor, String(payload.teamId ?? ""));
      return Response.json({ ok: true });
    }
    if (action === "team-logo-source" || action === "team-logo-remove") {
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
      delete payload.channelForum;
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
        payload.channelForum = found?.forum;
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
    if ("error" in outcome) {
      if (outcome.staleLabel) return jsonError(outcome.error, 412);
      throw new InputError(outcome.error);
    }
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
