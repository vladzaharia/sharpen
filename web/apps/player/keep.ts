import { jerseyColors } from "../../../src/core/jerseys";
import type { Agenda, Commitment } from "../../../src/mobile/model";
import type {
  IceSession,
  LineupSlot,
  PlayerAsk,
  PlayerGame,
  PlayerGameRow,
  PlayerHome,
  PlayerIce,
  PlayerSchedule,
  SharpeningOffer,
  StreamItem,
  TeamEvent,
} from "../../../src/player/views";
import type { GameAnnouncement } from "../../../src/team/announcements";
import type { TeamRoom } from "../../../src/team/rink/room";
import type { WhosIn } from "../../../src/team/whos-in";
import { keptClock } from "../../keep";
import {
  type Keep,
  type KeptPart,
  pick,
  untilOthersInGame,
  untilOwn,
  withoutIds,
  words,
} from "../../offline/policy";
import type { MyTeam, PlayerMe, Read, TeamGoals } from "./api";
import { headerOf, type PlayerHeader } from "./header";

/*
 * The fields of Stride's reads that stay on the phone. People are named by the
 * id of their player record, never by a Discord id. Left out everywhere: the
 * token for writes, a no-show, who reported a room, the reader's note on a game
 * that is over. Words come through `words`: anybody may have written an id into them.
 */

const each = <From, To>(rows: From[] | undefined, keep: (row: From) => To) =>
  (rows ?? []).map(keep);

const room = (value: TeamRoom): TeamRoom => ({
  ...pick(value, ["source", "reportedAt", "revision", "canReport"]),
  ...words(value, ["label"]),
  reportedBy: null,
});

const guest = (value: NonNullable<PlayerGameRow["guest"]>) => {
  if (value.state === "closed") return pick(value, ["state"]);
  if (value.state === "accepted")
    return pick(value, ["state", "seat", "position", "askId"]);
  return {
    ...words(value, ["line"]),
    ...pick(value, [
      "state",
      "seat",
      "position",
      "askId",
      "until",
      "closesAt",
      "turnEnded",
    ]),
  };
};

/** A game as a list shows it. It names nobody but the reader. */
const gameRow = (row: PlayerGameRow): PlayerGameRow => ({
  ...words(row, ["rink", "teamName", "opponent", "place", "spot"]),
  ...pick(row, [
    "id",
    "jersey",
    "teamId",
    "opponentLogo",
    "kind",
    "home",
    "startsAt",
    "endsAt",
    "timeZone",
    "state",
    "previousStartsAt",
    "reconfirm",
    "duties",
    "clash",
    "here",
    "teamLogo",
    "teamColor",
    "opponentTeamLogo",
    "opponentColor",
  ]),
  ...(row.room && { room: room(row.room) }),
  ...(row.guest && { guest: guest(row.guest) }),
  mine: row.mine && {
    ...pick(row.mine, [
      "status",
      "late",
      "leavesEarly",
      "away",
      "version",
      "movedUpAt",
    ]),
    ...(row.state === "final" ? { note: "" } : words(row.mine, ["note"])),
    runningLate:
      row.mine.runningLate && pick(row.mine.runningLate, ["at", "minutes"]),
  },
  waitlist: row.waitlist && pick(row.waitlist, ["place", "seat"]),
  clashWith: row.clashWith && {
    ...pick(row.clashWith, ["id", "startsAt"]),
    ...words(row.clashWith, ["name", "out"]),
  },
  result: row.result && {
    ...pick(row.result, [
      "score",
      "unofficial",
      "goalsFor",
      "goalsAgainst",
      "decidedIn",
      "forfeit",
    ]),
    mvp: null,
  },
  mark: null,
  ...(row.dutyCount && {
    dutyCount: pick(row.dutyCount, ["covered", "total"]),
  }),
  ...(row.myLine && {
    myLine: pick(row.myLine, [
      "goalie",
      "goals",
      "assists",
      "points",
      "pim",
      "saves",
      "goalsAgainst",
    ]),
  }),
});

/** The one game a copy is about, with its MVP: such a copy ends a day after the game. */
const fullGame = (row: PlayerGameRow): PlayerGameRow => {
  const { result, ...rest } = gameRow(row);
  return {
    ...rest,
    result: result &&
      row.result && {
        ...result,
        ...pick(row.result, ["mvpPersonId", "mvpNumeral"]),
        ...words(row.result, ["mvp"]),
      },
  };
};

const ask = (value: PlayerAsk): PlayerAsk => ({
  ...words(value, ["line"]),
  ...pick(value, [
    "seat",
    "position",
    "askId",
    "until",
    "closesAt",
    "turnEnded",
  ]),
  game: gameRow(value.game),
});

const event = (value: TeamEvent): TeamEvent => ({
  ...pick(value, [
    "gameId",
    "id",
    "teamId",
    "timeZone",
    "myAnswerVersion",
    "startsAt",
    "endsAt",
    "cancelled",
    "myAnswer",
    "canAnswer",
  ]),
  ...words(value, ["teamName", "title", "place", "note"]),
  ...(value.inNumbers && { inNumbers: value.inNumbers.map(String) }),
  ...(value.game && {
    game: {
      ...pick(value.game, [
        "id",
        "kind",
        "status",
        "startsAt",
        "endsAt",
        "timeZone",
        "linkedStartsAt",
      ]),
      ...words(value.game, ["opponent"]),
    },
  }),
  counts: pick(value.counts, ["in", "maybe", "out"]),
});

const ice = (value: IceSession): IceSession => ({
  ...pick(value, [
    "key",
    "kind",
    "rinkId",
    "monday",
    "startsAt",
    "endsAt",
    "goingCount",
    "goingSkaters",
    "goingGoalies",
    "mine",
    "as",
    "state",
    "canGo",
    "wentUntil",
    "goingAs",
    "defaultAs",
  ]),
  ...words(value, [
    "kindName",
    "title",
    "rinkName",
    "surface",
    "lockerRooms",
    "gear",
    "name",
    "group",
    "spots",
  ]),
  ...(value.source && {
    source: {
      ...pick(value.source, ["url", "timeZone"]),
      ...words(value.source, ["areaName"]),
    },
  }),
});

const offer = (value: SharpeningOffer): SharpeningOffer => ({
  ...pick(value, [
    "sessionId",
    "gameId",
    "startsAt",
    "free",
    "hollowId",
    "expiresAt",
  ]),
  ...words(value, ["description", "hollow"]),
});

const announcement = (value: GameAnnouncement): GameAnnouncement => ({
  ...pick(value, [
    "id",
    "gameId",
    "audience",
    "createdAt",
    "updatedAt",
    "version",
    "dismissed",
  ]),
  ...words(value, ["text", "by"]),
});

const seat = <Value extends { name: string }, Key extends keyof Value>(
  value: Value,
  keys: readonly Key[],
) => ({ ...pick(value, keys), name: withoutIds(value.name) });

const limits = (value: { in: number; max: number | null }) =>
  pick(value, ["in", "max"]);

const hero = (value: PlayerGame["hero"]): PlayerGame["hero"] => ({
  ...pick(value, ["stage", "jersey", "until"]),
  ...words(value, ["lockerRoom"]),
  game: fullGame(value.game),
  ...(value.events && { events: each(value.events, event) }),
  ...(value.announcements && {
    announcements: each(value.announcements, announcement),
  }),
  counts: value.counts && {
    skaters: limits(value.counts.skaters),
    goalies: limits(value.counts.goalies),
    waitlist: pick(value.counts.waitlist, ["skaters", "goalies"]),
  },
  ...(value.lineup && {
    lineup: {
      ...pick(value.lineup, ["slot"]),
      ...words(value.lineup, ["label"]),
      mates: each(value.lineup.mates, (mate) =>
        seat(mate, ["slot", "personId", "numeral", "position"]),
      ),
      goalie:
        value.lineup.goalie &&
        seat(value.lineup.goalie, ["personId", "numeral"]),
    },
  }),
});

const item = (value: StreamItem): StreamItem => {
  switch (value.kind) {
    case "ask":
      return { ...pick(value, ["kind", "actBy"]), ask: ask(value.ask) };
    case "time-changed":
    case "unanswered":
      return { ...pick(value, ["kind", "actBy"]), game: gameRow(value.game) };
    case "game":
      return {
        ...pick(value, ["kind", "actBy", "startsAt"]),
        game: gameRow(value.game),
      };
    case "ice":
      return {
        ...pick(value, ["kind", "actBy", "startsAt"]),
        session: ice(value.session),
      };
    case "event":
      return {
        ...pick(value, ["kind", "actBy", "startsAt"]),
        event: event(value.event),
      };
  }
};

const teams = (value: { id: string; name: string }[]) =>
  each(value, (team) => ({
    ...pick(team, ["id"]),
    ...words(team, ["name"]),
  }));
/** The teams of the games and events in a list. */
const teamsOf = (rows: (StreamItem | PlayerSchedule["items"][number])[]) =>
  rows.flatMap((row) => {
    if ("game" in row) return row.game.teamId;
    if ("ask" in row) return row.ask.game.teamId;
    return "event" in row ? row.event.teamId : [];
  });

/** Whose copy it is, and the clock it was read with. */
const envelope = (data: Read<object>) => ({
  guildId: data.guildId,
  serverClock: keptClock(data.serverClock),
});
const token = { csrf: "" };

const homeFields = (data: Read<PlayerHome>) => ({
  ...envelope(data),
  ...pick(data, ["gameDay", "timeZone", "now"]),
  hero: data.hero && hero(data.hero),
  stream: each(data.stream, item),
  ...(data.availableIce && {
    availableIce: each(data.availableIce, (row) => ({
      ...pick(row, ["key", "kind", "rinkId", "startsAt", "endsAt"]),
      ...words(row, ["kindName", "rinkName", "surface", "group"]),
    })),
  }),
  lastGame: data.lastGame && gameRow(data.lastGame),
  sharpening: each(data.sharpening, offer),
  teams: teams(data.teams),
});
export const keepHome: Keep<Read<PlayerHome>, ReturnType<typeof homeFields>> = {
  of: "person",
  teams: ({ hero, stream, lastGame }) => [
    ...(hero ? [hero.game, ...(hero.events ?? [])] : []).map(
      ({ teamId }) => teamId,
    ),
    ...teamsOf(stream),
    ...(lastGame ? [lastGame.teamId] : []),
  ],
  myTeams: ({ teams }) => teams.map(({ id }) => id),
  names: true,
  version: 1,
  fields: homeFields,
  restore: (kept) => ({ ...kept, ...token }),
  until: ({ hero }, confirmed) =>
    Math.min(
      untilOwn(confirmed),
      hero ? untilOthersInGame(hero.game.endsAt) : Infinity,
    ),
};

/** An event of the schedule keeps its counts, not the sweaters behind them. */
const unnumbered = (value: TeamEvent): TeamEvent => {
  const { inNumbers: _, ...kept } = event(value);
  return kept;
};

const scheduleFields = (data: Read<PlayerSchedule>) => ({
  ...envelope(data),
  ...pick(data, ["gameDay", "from", "to", "iceTimeZone", "timeZone", "now"]),
  teams: teams(data.teams),
  items: each(data.items, (row): PlayerSchedule["items"][number] => {
    switch (row.type) {
      case "game":
        return { ...pick(row, ["type", "startsAt"]), game: gameRow(row.game) };
      case "sharpening":
        return {
          ...pick(row, ["type", "startsAt", "sessionId", "slot"]),
          ...words(row, ["description", "hollow"]),
        };
      case "ice":
        return {
          ...pick(row, ["type", "startsAt"]),
          session: ice(row.session),
        };
      case "event":
        return {
          ...pick(row, ["type", "startsAt"]),
          event: unnumbered(row.event),
        };
    }
  }),
  arenas: each(data.arenas, (arena) => ({
    ...pick(arena, ["rinkId", "region", "count", "knownThrough"]),
    ...words(arena, ["name"]),
    urls: pick(arena.urls, ["stick-puck", "drop-in"]),
  })),
  regions: teams(data.regions),
});
const iceFields = (data: Read<PlayerIce>) => ({
  ...envelope(data),
  ...pick(data, [
    "from",
    "to",
    "now",
    "timeZone",
    "iceTimeZone",
    "status",
    "types",
  ]),
  ...words(data, ["areaName"]),
  sessions: each(data.sessions, ice),
  arenas: each(data.arenas, (arena) => ({
    ...pick(arena, ["rinkId", "region"]),
    ...words(arena, ["name"]),
    listings: each(arena.listings, (listing) => ({
      ...pick(listing, ["kind", "url"]),
      weeks: each(listing.weeks, (week) =>
        pick(week, ["monday", "through", "stale"]),
      ),
    })),
  })),
  regions: teams(data.regions),
});
/** Rink times as last read, so their age still shows after a reload without a signal. */
export const keepIce: Keep<Read<PlayerIce>, ReturnType<typeof iceFields>> = {
  of: "person",
  teams: () => [],
  names: false,
  version: 1,
  fields: iceFields,
  restore: (kept) => ({ ...kept, ...token }),
  until: (_, confirmed) => untilOwn(confirmed),
};

/** Counts and the reader's own answers; nobody else is named, no MVP either. */
export const keepSchedule: Keep<
  Read<PlayerSchedule>,
  ReturnType<typeof scheduleFields>
> = {
  of: "person",
  teams: ({ items }) => teamsOf(items),
  names: false,
  version: 1,
  fields: scheduleFields,
  restore: (kept) => ({ ...kept, ...token }),
  until: (_, confirmed) => untilOwn(confirmed),
};

const goalsFields = (data: Read<TeamGoals>) => ({
  ...envelope(data),
  ...pick(data, ["gameDay", "now", "timeZone"]),
  seasons: each(data.seasons ?? [], (row) => pick(row, ["id", "name"])),
  goals: data.goals && {
    ...pick(data.goals, [
      "teamId",
      "season",
      "over",
      "most",
      "offered",
      "canEdit",
    ]),
    ...(data.goals.counts && {
      counts: each(data.goals.counts, (row) =>
        pick(row, ["kind", "now", "played", "left", "rate"]),
      ),
    }),
    goals: each(data.goals.goals, (row) => ({
      ...pick(row, [
        "kind",
        "number",
        "version",
        "now",
        "played",
        "left",
        "rate",
        "state",
        "reachedGame",
      ]),
      games: each(row.games, (game) =>
        pick(game, ["id", "startsAt", "opponent", "value"]),
      ),
    })),
  },
});
/** What the team plays for and where it stands. Who set a goal does not stay. */
export const keepGoals: Keep<
  Read<TeamGoals>,
  ReturnType<typeof goalsFields>
> = {
  of: "person",
  teams: ({ goals }) => (goals ? [goals.teamId] : []),
  names: false,
  version: 1,
  fields: goalsFields,
  restore: (kept) => ({ ...kept, ...token }),
  until: (_, confirmed) => untilOwn(confirmed),
};

const whosIn = (value: WhosIn): WhosIn => ({
  header: {
    skaters: limits(value.header.skaters),
    goalies: value.header.goalies,
  },
  groups: each(value.groups, (group) => ({
    key: group.key,
    rows: each(group.rows, (row) =>
      seat(row, [
        "personId",
        "numeral",
        "position",
        "sub",
        "late",
        "lateMinutes",
        "leavesEarly",
        "reconfirm",
        "duties",
        "place",
      ]),
    ),
  })),
  gap: value.gap && {
    maybe: value.gap.maybe,
    maybeName: value.gap.maybeName && withoutIds(value.gap.maybeName),
  },
  duties: each(value.duties, (duty) => seat(duty, ["duty", "personId"])),
  ...pick(value, ["viewerIsSub", "skatersTogether"]),
});

const slot = (value: LineupSlot): LineupSlot =>
  seat(value, ["slot", "personId", "numeral", "position", "mine"]);

const gameFields = (data: Read<PlayerGame>) => ({
  ...envelope(data),
  ...pick(data, ["gameDay", "now", "statsFor", "runningLate", "jersey"]),
  ...words(data, ["lockerRoom", "rink"]),
  ...(data.room && { room: room(data.room) }),
  game: fullGame(data.game),
  hero: hero(data.hero),
  whoIsIn: whosIn(data.whoIsIn),
  duties: each(data.duties, (duty) => ({
    ...pick(duty, [
      "duty",
      "personId",
      "mine",
      "mayPass",
      "mayTake",
      "version",
      "number",
    ]),
    holder: duty.holder && withoutIds(duty.holder),
  })),
  sharpening: data.sharpening && offer(data.sharpening),
  ask: data.ask && ask(data.ask),
  played: data.played && {
    goalies: each(data.played.goalies, (row) =>
      seat(row, ["personId", "numeral", "position", "saves", "savePct"]),
    ),
    skaters: each(data.played.skaters, (row) =>
      seat(row, ["personId", "numeral", "position", "g", "a", "p", "pim"]),
    ),
    goals: each(data.played.goals, withoutIds),
    ...(data.played.goalRows && {
      goalRows: each(data.played.goalRows, (row) => ({
        ...pick(row, ["period", "overtime", "time", "numeral", "mine"]),
        scorer: withoutIds(row.scorer),
        assists: each(row.assists, withoutIds),
      })),
    }),
  },
  ...(data.lineup && {
    lineup: {
      lines: each(data.lineup.lines, (line) => ({
        ...words(line, ["label"]),
        slots: each(line.slots, slot),
      })),
      goalies: each(data.lineup.goalies, slot),
    },
  }),
  opponent: data.opponent && {
    ...words(data.opponent, ["name"]),
    skaters: each(data.opponent.skaters, (row) =>
      seat(row, ["games", "goals", "assists", "points"]),
    ),
  },
});
export const keepGame: Keep<Read<PlayerGame>, ReturnType<typeof gameFields>> = {
  of: "team",
  team: ({ game }) => game.teamId,
  names: true,
  version: 1,
  fields: gameFields,
  restore: (kept) => ({ ...kept, ...token }),
  until: ({ game }, confirmed) =>
    Math.min(untilOwn(confirmed), untilOthersInGame(game.endsAt)),
};

const ownTeam = (value: MyTeam) => ({
  ...pick(value, ["id", "numeral", "logo", "color", "role", "hone"]),
  ...words(value, ["name"]),
  jerseyColors: jerseyColors(value.jerseyColors),
});
const headerFields = (me: Read<PlayerMe>) => {
  const header = headerOf(me);
  return {
    ...envelope(header),
    ...pick(header, ["personId", "numeral", "timeZone"]),
    ...words(header, ["name"]),
    teams: each(header.teams, ownTeam),
    memberships: each(header.memberships, ownTeam),
  };
};
/** Who the reader is, as Stride's header says it. The rest of their registration, with their number, waits for the server. */
export const keepHeader: KeptPart<
  Read<PlayerMe>,
  Read<PlayerHeader>,
  ReturnType<typeof headerFields>
> = {
  of: "person",
  teams: ({ teams }) => teams.map(({ id }) => id),
  myTeams: ({ teams }) => teams.map(({ id }) => id),
  names: false,
  version: 1,
  fields: headerFields,
  restore: (kept) => ({ ...kept, ...token }),
  until: (_, confirmed) => untilOwn(confirmed),
};

const commitment = ({ plan, ...entry }: Commitment): Commitment => ({
  ...pick(entry, ["gameId", "teamId", "role", "dressMinutes"]),
  ...pick(entry, ["declined", "returnOnly"]),
  plan: {
    ...pick(plan, ["id", "kind", "teamId", "start", "end", "zone"]),
    ...pick(plan, ["confirmed", "cancelled", "final", "leave", "arrive"]),
    ...pick(plan, ["dress", "headHome", "back", "pack", "jersey", "dutyIds"]),
    ...pick(plan, ["published"]),
    ...words(plan, ["title", "place", "team", "opponent", "spot", "room"]),
    ...words(plan, ["reply"]),
    ...(plan.duties && { duties: plan.duties.map(withoutIds) }),
  },
});

/**
 * The player's plans, so the trip and the bag open without a signal. Left out:
 * the credential for background reads, training, and whatever only a captain reads.
 */
export const keepAgenda: Keep<Agenda, Agenda> = {
  of: "person",
  teams: ({ teams }) => teams.map(({ id }) => id),
  names: false,
  version: 1,
  fields: (agenda) => ({
    ...pick(agenda, ["app", "guild", "scope", "at", "expires", "from", "to"]),
    ...pick(agenda, ["zone", "incomplete"]),
    teams: agenda.teams.map(({ id, name }) => ({
      id,
      name: withoutIds(name),
    })),
    ...(agenda.rules && {
      rules: agenda.rules.map(({ id, title, path }) => ({
        id,
        title: withoutIds(title),
        path,
      })),
    }),
    entries: agenda.entries.map(commitment),
  }),
  restore: (kept) => kept,
  until: (_, confirmed) => untilOwn(confirmed),
};
