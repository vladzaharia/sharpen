import { recordVerified } from "../../src/core/slots";
import { setPicks } from "../../src/stick-puck/going";
import { SEATTLE } from "../../src/stick-puck/packs/seattle";
import { saveSpSettings } from "../../src/stick-puck/settings";
import { localDate, mondayOf } from "../../src/stick-puck/time";
import {
  type Session,
  sessionKey,
  type WeekSnapshot,
} from "../../src/stick-puck/types";
import type { Answer } from "../../src/team/availability";
import { planGamePosts } from "../../src/team/posts";
import { admin, guildId, registerPlayer } from "../helpers";
import { fakeRinks } from "../stick-puck-fixtures";
import { type Bench, clock } from "./bench";

// The design's own cast (cast.js): the same names, numbers and days, so a built scene can be laid beside a drawn one.
const roles = {
  team: "100000000000000301",
  captains: "100000000000000302",
};
const person = (number: number, captain = false) => ({
  number,
  id: String(100000000000000400n + BigInt(number)),
  roles: captain ? [roles.captains, roles.team] : [roles.team],
});
export const PEOPLE = {
  Bo: person(8),
  Rae: person(9),
  Tay: person(17),
  Kim: person(19, true),
  Nik: person(4, true),
  Sam: person(7),
  Pat: person(14),
  Lu: person(27),
  Dee: person(31),
  Remy: person(30),
  Cole: person(35),
  Jo: person(22),
  Moe: person(12),
  Ola: person(2),
  Theo: person(90),
  Robin: person(55),
  "Bartholomew-James": person(41),
  Wojciechowska: person(66),
};
export type Person = keyof typeof PEOPLE;
export const CHANNELS = {
  "ice-owls": "100000000000000501",
  captains: "100000000000000504",
  "ice-owls-subs": "100000000000000506",
  "ice-times": "100000000000000511",
  sharpening: "100000000000000512",
};
export type Channel = keyof typeof CHANNELS;
/** Which of the design's people, roles and channels each id is. */
export const CLUB = {
  people: Object.fromEntries(
    Object.values(PEOPLE).map(({ id, number }) => [id, String(number)]),
  ),
  roles: { [roles.team]: "301", [roles.captains]: "302" },
  channels: Object.fromEntries(
    Object.entries(CHANNELS).map(([name, id]) => [id, { name }]),
  ),
};
export const TEAM = "ice-owls";

type Add = (bench: Bench) => Promise<unknown>;
/** The Ice Owls at this hour in Los Angeles: the team, its players and its channels, and then what the scene adds. */
export const club =
  (local: string, ...adds: Add[]): Add =>
  async (bench) => {
    bench.at(local);
    await bench.inServer(({ storage }, sql) => {
      storage.kv.put("guild-id", guildId);
      storage.kv.put("settings", {
        ...storage.kv.get<object>("settings"),
        captainRoleId: roles.captains,
        alternateRoleId: "",
      });
      sql.exec(
        "INSERT INTO teams (id, name, label_color, channel_id, channel_confirmed_at) VALUES (?, 'Ice Owls', '#7fd6f7', ?, 1)",
        TEAM,
        CHANNELS["ice-owls"],
      );
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        TEAM,
        roles.team,
      );
      for (const [name, { id, number, roles: held }] of Object.entries(
        PEOPLE,
      )) {
        sql.exec(
          "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
          name,
          name,
          String(number),
        );
        sql.exec(
          "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
          id,
          name,
          JSON.stringify(held),
        );
      }
      recordVerified(storage, Object.values(CHANNELS));
    });
    for (const add of adds) await add(bench);
  };

/** A game of the Ice Owls, by default the season's one: Thursday, December 17, 9:30 PM against Northshore. Its card is due. */
export const game =
  ({
    id = "northshore",
    at = "2026-12-17T21:30",
    opponent = "Northshore",
    rink = "Rink 2",
    jersey = "dark",
    kind = "game",
  } = {}): Add =>
  (bench) =>
    bench.inServer((core, sql) => {
      const [date, time] = at.split("T");
      sql.exec(
        "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, rink, jersey, kind, source, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'America/Los_Angeles', ?, ?, ?, ?, ?, ?, 'manual', 'scheduled', 0, 0)",
        id,
        TEAM,
        clock(at),
        clock(at) + 75 * 60,
        date,
        time,
        opponent,
        rink,
        jersey,
        kind,
      );
      planGamePosts(core, Math.floor(Date.now() / 1000));
    });

/** Answers already given for a game, in this order. */
export const answers =
  (given: Partial<Record<Person, Answer>>, gameId = "northshore"): Add =>
  (bench) =>
    bench.inServer((_, sql) => {
      Object.entries(given).forEach(([name, status], n) => {
        sql.exec(
          `INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
           VALUES (?, ?, ?, 'card', ?, ?, ?)`,
          gameId,
          name,
          status,
          name,
          n,
          n,
        );
      });
    });

/** The night before the game: five slots from 8:00 PM on December 17, posted, and who has reserved which hollow. */
export const sharpening =
  ({
    reserved = { Kim: "radius-1_2", Rae: "radius-5_8" },
  }: {
    reserved?: Partial<Record<Person, string>>;
  } = {}): Add =>
  async (bench) => {
    await bench.command(
      "sharpen",
      [
        { name: "date", type: 3, value: "2026-12-17" },
        { name: "time", type: 3, value: "20:00" },
        { name: "description", type: 3, value: "Ice Owls vs Northshore" },
        { name: "slots", type: 4, value: 5 },
        { name: "post_days_before", type: 4, value: 2 },
      ],
      "Kim",
      "sharpening",
      "32",
    );
    // Two days ahead of the session, at its own hour.
    bench.at("2026-12-15T20:00");
    await bench.alarm();
    for (const [name, hollow] of Object.entries(reserved)) {
      await skates(name as Person, hollow)(bench);
      await bench.press("sharpen:reserve", name as Person);
      await bench.submit({ hollow }, name as Person);
    }
  };

/** A profile with the hollow he skates on. */
export const skates =
  (name: Person, hollow = "radius-1_2"): Add =>
  () =>
    registerPlayer(PEOPLE[name].id, hollow);

/** An ice time of the Iceplex: its hour in Los Angeles, the spots left, who of the club goes, and what else the arena lists. */
export type IceTime = {
  at: string;
  left?: number;
  going?: Person[];
  /** Who of the club goes in goal. */
  goal?: Person[];
  /** A drop-in's goalie spots left. */
  goalies?: number;
  /** Another arena than the Iceplex. */
  rink?: string;
} & Partial<
  Pick<Session, "kind" | "name" | "group" | "lockerRooms" | "posting">
>;
const weekOf = (at: number) => mondayOf(localDate(at, "America/Los_Angeles"));
/** What the rinks answer: these times, and whether and how far the schedule can be read. */
const listing =
  (
    times: IceTime[],
    { read = true, ...status }: { read?: boolean; listedTo?: string } = {},
  ) =>
  async (from: string): Promise<WeekSnapshot> => ({
    from,
    version: `${from}:${JSON.stringify(times)}`,
    sessions: times
      .map((time) => session(time))
      .filter(({ startsAt }) => weekOf(startsAt) === from),
    rinks: SEATTLE.rinks.flatMap(({ id }) =>
      (["stick-puck", "drop-in"] as const).map((kind) => ({
        id,
        kind,
        fetchedAt: read ? Date.now() : null,
        stale: !read,
        ...status,
      })),
    ),
  });
const session = ({
  at,
  left,
  goalies,
  kind = "stick-puck",
  going: _,
  goal: __,
  rink = "kraken",
  ...rest
}: IceTime): Session => ({
  rinkId: rink,
  ref: at,
  kind,
  ...(kind === "stick-puck" && { surface: "Rink 3" }),
  startsAt: clock(at),
  endsAt: clock(at) + 75 * 60,
  ...(left !== undefined && { spots: { left, capacity: 34 } }),
  ...(goalies !== undefined && { goalies: { left: goalies, capacity: 2 } }),
  ...rest,
});
/** The arena lists these times from now on. */
export const relist = (bench: Bench, ...what: Parameters<typeof listing>) => {
  bench.rinks = fakeRinks({ week: listing(...what) });
};
/** The ice times of the only rink the club follows; each week's post goes out the Sunday before, at 6:00 PM. */
export const iceTimes =
  (...what: Parameters<typeof listing>): Add =>
  async (bench) => {
    relist(bench, ...what);
    const [times] = what;
    await bench.inServer((_, sql) =>
      saveSpSettings(
        sql,
        {
          area: "seattle",
          groups: [
            "drop-in:45-plus",
            "drop-in:female",
            ...times.flatMap(({ group, name }) =>
              group === "named" && name
                ? [`drop-in:named:${name.toLowerCase()}` as const]
                : [],
            ),
          ],
          ...((!times.length ||
            times.some(({ kind }) => kind !== "drop-in")) && {
            channelId: CHANNELS["ice-times"],
          }),
          ...(times.some(({ kind }) => kind === "drop-in") && {
            dropInChannelId: CHANNELS["ice-times"],
          }),
          follow: {
            all: false,
            regions: [],
            rinks: [
              ...new Set(times.map(({ rink }) => rink ?? "kraken")),
            ].concat(times.length ? [] : ["kraken"]),
          },
        },
        admin.id,
        // Set the day before: a rink followed only now still waits for its first ice times.
        Date.now() - 86_400_000,
      ),
    );
    await bench.alarm();
    await bench.inServer((core) => {
      for (const time of times)
        for (const name of [...(time.going ?? []), ...(time.goal ?? [])]) {
          const one = session(time);
          const key = sessionKey(one);
          setPicks(
            core,
            weekOf(one.startsAt),
            one.rinkId,
            PEOPLE[name].id,
            [key],
            [key],
            Date.now(),
            one.kind,
            time.goal?.includes(name) ? [key] : [],
          );
        }
    });
    if (times.some(({ going, goal }) => going || goal)) await bench.alarm();
  };
