import type {
  IceSession,
  LineupSlot,
  PlayerAsk,
  PlayerGame,
  PlayerGameRow,
  PlayerHome,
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
} from "../../offline/policy";
import type { MyTeam, PlayerMe, Read } from "./api";
import { headerOf, type PlayerHeader } from "./header";

/*
 * The fields of Stride's reads that stay on the phone. People are named by the
 * id of their player record, never by a Discord id. Left out everywhere: the
 * token for writes, a no-show, who reported a room.
 */

const each = <From, To>(rows: From[] | undefined, keep: (row: From) => To) =>
  (rows ?? []).map(keep);

const room = (value: TeamRoom): TeamRoom => ({
  ...pick(value, ["label", "source", "reportedAt", "revision", "canReport"]),
  reportedBy: null,
});

const guest = (value: NonNullable<PlayerGameRow["guest"]>) => {
  if (value.state === "closed") return pick(value, ["state"]);
  if (value.state === "accepted")
    return pick(value, ["state", "seat", "position"]);
  return pick(value, [
    "state",
    "seat",
    "position",
    "askId",
    "until",
    "closesAt",
    "turnEnded",
  ]);
};

const gameRow = (row: PlayerGameRow): PlayerGameRow => ({
  ...pick(row, [
    "id",
    "rink",
    "jersey",
    "teamId",
    "teamName",
    "opponent",
    "opponentLogo",
    "kind",
    "home",
    "startsAt",
    "endsAt",
    "timeZone",
    "state",
    "previousStartsAt",
    "reconfirm",
    "place",
    "duties",
    "spot",
    "clash",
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
      "note",
      "away",
      "version",
    ]),
    runningLate:
      row.mine.runningLate && pick(row.mine.runningLate, ["at", "minutes"]),
  },
  waitlist: row.waitlist && pick(row.waitlist, ["place", "seat"]),
  clashWith:
    row.clashWith && pick(row.clashWith, ["id", "name", "startsAt", "out"]),
  result:
    row.result &&
    pick(row.result, [
      "score",
      "unofficial",
      "goalsFor",
      "goalsAgainst",
      "decidedIn",
      "forfeit",
      "mvp",
      "mvpPersonId",
      "mvpNumeral",
    ]),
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

const ask = (value: PlayerAsk): PlayerAsk => ({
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
    "teamName",
    "timeZone",
    "myAnswerVersion",
    "title",
    "startsAt",
    "endsAt",
    "place",
    "cancelled",
    "myAnswer",
    "canAnswer",
  ]),
  note: withoutIds(value.note),
  ...(value.game && {
    game: pick(value.game, [
      "id",
      "opponent",
      "kind",
      "status",
      "startsAt",
      "endsAt",
      "timeZone",
      "linkedStartsAt",
    ]),
  }),
  counts: pick(value.counts, ["in", "maybe", "out"]),
});

const ice = (value: IceSession): IceSession => ({
  ...pick(value, [
    "key",
    "kind",
    "kindName",
    "title",
    "rinkId",
    "rinkName",
    "monday",
    "startsAt",
    "endsAt",
    "surface",
    "lockerRooms",
    "gear",
    "name",
    "group",
    "spots",
    "goingCount",
    "goingSkaters",
    "goingGoalies",
    "mine",
    "as",
    "state",
    "canGo",
    "goingAs",
    "defaultAs",
  ]),
  ...(value.source && {
    source: pick(value.source, ["url", "areaName", "timeZone"]),
  }),
});

const offer = (value: SharpeningOffer): SharpeningOffer =>
  pick(value, [
    "sessionId",
    "gameId",
    "description",
    "startsAt",
    "free",
    "hollow",
    "hollowId",
    "expiresAt",
  ]);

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
  text: withoutIds(value.text),
  by: value.by && withoutIds(value.by),
});

const seat = <Value extends { name: string }, Key extends keyof Value>(
  value: Value,
  keys: readonly Key[],
) => ({ ...pick(value, keys), name: withoutIds(value.name) });

const limits = (value: { in: number; max: number | null }) =>
  pick(value, ["in", "max"]);

const hero = (value: PlayerGame["hero"]): PlayerGame["hero"] => ({
  ...pick(value, ["stage", "lockerRoom", "jersey", "until"]),
  game: gameRow(value.game),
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
      ...pick(value.lineup, ["slot", "label"]),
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
  each(value, (team) => pick(team, ["id", "name"]));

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
    availableIce: each(data.availableIce, (row) =>
      pick(row, [
        "kind",
        "kindName",
        "rinkId",
        "rinkName",
        "surface",
        "group",
        "startsAt",
        "endsAt",
      ]),
    ),
  }),
  lastGame: data.lastGame && gameRow(data.lastGame),
  sharpening: each(data.sharpening, offer),
  teams: teams(data.teams),
});
export const keepHome: Keep<Read<PlayerHome>, ReturnType<typeof homeFields>> = {
  of: "person",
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

const scheduleFields = (data: Read<PlayerSchedule>) => ({
  ...envelope(data),
  ...pick(data, ["gameDay", "from", "to", "iceTimeZone", "timeZone", "now"]),
  teams: teams(data.teams),
  items: each(data.items, (row): PlayerSchedule["items"][number] => {
    switch (row.type) {
      case "game":
        return { ...pick(row, ["type", "startsAt"]), game: gameRow(row.game) };
      case "sharpening":
        return pick(row, [
          "type",
          "startsAt",
          "sessionId",
          "description",
          "slot",
          "hollow",
        ]);
      case "ice":
        return {
          ...pick(row, ["type", "startsAt"]),
          session: ice(row.session),
        };
      case "event":
        return { ...pick(row, ["type", "startsAt"]), event: event(row.event) };
    }
  }),
  arenas: each(data.arenas, (arena) => ({
    ...pick(arena, ["rinkId", "name", "region", "count", "knownThrough"]),
    urls: pick(arena.urls, ["stick-puck", "drop-in"]),
  })),
  regions: each(data.regions, (region) => pick(region, ["id", "name"])),
});
/** Counts and the reader's own answers; nobody else is named. */
export const keepSchedule: Keep<
  Read<PlayerSchedule>,
  ReturnType<typeof scheduleFields>
> = {
  of: "person",
  names: false,
  version: 1,
  fields: scheduleFields,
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
  ...pick(data, [
    "gameDay",
    "now",
    "statsFor",
    "runningLate",
    "lockerRoom",
    "jersey",
    "rink",
  ]),
  ...(data.room && { room: room(data.room) }),
  game: gameRow(data.game),
  hero: hero(data.hero),
  whoIsIn: whosIn(data.whoIsIn),
  duties: each(data.duties, (duty) => ({
    ...pick(duty, ["duty", "personId", "mine", "mayPass"]),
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
        label: line.label,
        slots: each(line.slots, slot),
      })),
      goalies: each(data.lineup.goalies, slot),
    },
  }),
  opponent: data.opponent && {
    name: data.opponent.name,
    skaters: each(data.opponent.skaters, (row) =>
      pick(row, ["name", "games", "goals", "assists", "points"]),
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

const ownTeam = (value: MyTeam) =>
  pick(value, [
    "id",
    "name",
    "numeral",
    "logo",
    "color",
    "jerseyColors",
    "role",
    "hone",
  ]);
const headerFields = (me: Read<PlayerMe>) => {
  const header = headerOf(me);
  return {
    ...envelope(header),
    ...pick(header, ["personId", "name", "numeral", "timeZone"]),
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
  names: false,
  version: 1,
  fields: headerFields,
  restore: (kept) => ({ ...kept, ...token }),
  until: (_, confirmed) => untilOwn(confirmed),
};
