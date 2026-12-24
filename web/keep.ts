import type { AppList } from "../src/apps";
import { type JerseyHint, jerseyColors } from "../src/core/jerseys";
import type { ProfileContext, Server } from "./client";
import { type Keep, pick, untilOwn, words } from "./offline/policy";
import { type ServerClock, serverNowMs } from "./server-clock";

/** A clock that still runs after the page is gone. */
export const keptClock = (sample?: ServerClock): ServerClock | undefined =>
  sample && {
    serverSeconds: Math.floor(serverNowMs(sample) / 1000),
    receivedAtMs: Date.now(),
  };

const server = (value: Server) => ({
  ...pick(value, [
    "id",
    "icon",
    "member",
    "administrator",
    "manager",
    "operator",
    "scheduler",
  ]),
  ...words(value, ["name"]),
});

export type Servers = {
  servers: Server[];
  /** Servers the person is in and may not use just now. What they left there stays. */
  paused?: string[];
  installUrl?: string;
};
const keptJersey = (jersey?: JerseyHint) => {
  const colors = jerseyColors(jersey?.jerseyColors);
  return colors && { jersey: { jerseyColors: colors } };
};
const keptApp = (app: AppList["apps"][number]) => ({
  ...words(app, ["id", "name", "route", "embedded", "fallback"]),
  servers: app.servers.map((club) => ({
    ...pick(club, ["guildId", "icon"]),
    ...words(club, ["name"]),
    ...(club.identity && {
      identity: {
        ...words(club.identity, ["name", "number"]),
        ...keptJersey(club.identity.jersey),
      },
    }),
  })),
});
/** `member`: the list of every server the person is in, not only those they run. */
export const keepServers = (
  member: boolean,
): Keep<Servers, { servers: Server[] }> => ({
  of: "person",
  teams: () => [],
  names: false,
  version: 1,
  opens: member
    ? {
        servers: ({ servers, paused = [] }) => [
          ...servers.map(({ id }) => id),
          ...paused,
        ],
      }
    : {},
  fields: ({ servers }) => ({ servers: servers.map(server) }),
  restore: (kept) => kept,
  until: (_, confirmed) => untilOwn(confirmed),
});

/** The person's own apps and the name and number they wear there. Left out: the
 * fact on each app, which goes out of date, and the teams it is about. */
export const keepApps: Keep<AppList, { apps: ReturnType<typeof keptApp>[] }> = {
  of: "person",
  teams: () => [],
  names: false,
  version: 1,
  opens: {},
  fields: ({ apps }) => ({ apps: apps.map(keptApp) }),
  restore: ({ apps }) => ({
    apps: apps.map((app) => ({
      ...app,
      servers: app.servers.map((club) => ({
        ...club,
        context: "",
        today: false,
      })),
    })),
  }),
  until: (_, confirmed) => untilOwn(confirmed),
};

/**
 * The person's own profile, which opens every page. Left out: the token for
 * writes, skate label codes, penalties, positions, and what a sharpener reads
 * for work.
 */
const profileFields = (data: ProfileContext) => {
  const { profile } = data;
  return {
    ...pick(data, [
      "now",
      "timeZone",
      "enabledModules",
      "administrator",
      "manager",
      "operator",
      "scheduler",
      "settings",
      "gameday",
      "player",
      "guildId",
    ]),
    hollows: data.hollows.map((hollow) => ({
      ...pick(hollow, ["id", "kind"]),
      ...words(hollow, ["label"]),
      guide: {
        ...pick(hollow.guide, ["position", "bite", "glide"]),
        ...words(hollow.guide, ["summary", "source"]),
      },
    })),
    clock: keptClock(data.serverClock),
    server: data.server && server(data.server),
    teams: data.teams.map(team),
    profile: {
      ...pick(profile, [
        "discord_id",
        "avatar",
        "registered_at",
        "preferred_hollow",
        "current_hollow",
      ]),
      ...words(profile, ["discord_name", "name", "team_name"]),
      person: {
        ...pick(profile.person, ["id", "number", "team_id"]),
        ...words(profile.person, ["name", "team_override"]),
      },
      team: profile.team && team(profile.team),
      reservations: profile.reservations.map((row) => ({
        ...words(row, ["description"]),
        ...pick(row, [
          "session_id",
          "channel_id",
          "starts_at",
          "session_starts_at",
          "slot",
          "hollow_id",
          "completed_at",
          "actual_hollow_id",
          "actual_cycles_per_blade",
          "actual_pairs",
          "outcome",
          "cancelled",
          "hollow_change",
        ]),
      })),
      history: profile.history.map((row) => ({
        ...words(row, ["description"]),
        ...pick(row, [
          "id",
          "session_id",
          "hollow_id",
          "created_at",
          "cycles",
          "passes_per_blade",
        ]),
      })),
      used_hollows: profile.used_hollows.map((row) =>
        pick(row, ["hollow_id", "completed", "last_used"]),
      ),
    },
  };
};
const team = (value: ProfileContext["teams"][number]) => ({
  ...pick(value, [
    "id",
    "role_ids",
    "logo_emoji_id",
    "logo_emoji_name",
    "label_color",
  ]),
  ...words(value, ["name"]),
});

export const keepProfile = (
  grants: (viewer: ProfileContext) => string,
): Keep<ProfileContext, ReturnType<typeof profileFields>> => ({
  of: "person",
  // It names the server's teams, and none of their games or players.
  teams: () => [],
  names: false,
  // 2: with the name to read.
  version: 2,
  opens: {
    person: ({ profile }) => ({
      discordId: profile.discord_id,
      personId: profile.person?.id ?? null,
    }),
    grants,
  },
  fields: profileFields,
  restore: ({ clock, profile, ...kept }) => ({
    ...kept,
    serverClock: clock,
    csrf: "",
    profile: { ...profile, codes: [] },
  }),
  until: (_, confirmed) => untilOwn(confirmed),
});
