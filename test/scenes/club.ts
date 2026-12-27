import { recordVerified } from "../../src/core/slots";
import { ICE_OWLS, player, SUB_GOALIES } from "../../src/review/cast";
import { setPicks } from "../../src/stick-puck/going";
import { PACKS } from "../../src/stick-puck/packs/index";
import { saveSpSettings } from "../../src/stick-puck/settings";
import { localDate, mondayOf } from "../../src/stick-puck/time";
import {
  type Session,
  sessionKey,
  type WeekSnapshot,
} from "../../src/stick-puck/types";
import { type Answer, requestReconfirm } from "../../src/team/availability";
import { onChanged } from "../../src/team/games";
import { planGamePosts } from "../../src/team/posts";
import { admin, guildId, workshop } from "../helpers";
import { fakeRinks } from "../stick-puck-fixtures";
import { type Bench, clock } from "./bench";
import { CRESTS } from "./crests";

// The one cast (src/review/cast.ts): each person's number is read from it. Hans sharpens and wears no sweater.
const roles = {
  team: "100000000000000301",
  captains: "100000000000000302",
  sharpeners: "100000000000000304",
};
const person = (number: string, captain = false) => ({
  number,
  id: String(100000000000000400n + BigInt(number)),
  roles: captain ? [roles.captains, roles.team] : [roles.team],
});
const owl = (name: string, captain = false) =>
  person(player(ICE_OWLS, name).number, captain);
const goalie = (name: string) => person(player(SUB_GOALIES, name).number);
export const PEOPLE = {
  Moreau: owl("Moreau"),
  Germaine: owl("Germaine"),
  Jonesy: owl("Jonesy"),
  Hollander: owl("Hollander", true),
  Dolo: owl("Dolo", true),
  Dunlop: owl("Dunlop"),
  Mendoza: owl("Mendoza"),
  Conway: owl("Conway"),
  Goldberg: owl("Goldberg"),
  Gaffney: goalie("Gaffney"),
  Belchior: goalie("Belchior"),
  Braden: owl("Braden"),
  Hans: {
    number: "",
    id: "100000000000000499",
    roles: [roles.sharpeners, roles.team],
  },
  Shoresy: owl("Shoresy"),
  Hitch: owl("Hitch"),
  Reed: owl("Reed"),
  Averman: owl("Averman"),
  Tyler: owl("Tyler"),
  Wu: owl("Wu"),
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
    Object.values(PEOPLE).map(({ id, number }) => [id, number]),
  ),
  roles: { [roles.team]: "301", [roles.captains]: "302" },
  channels: Object.fromEntries(
    Object.entries(CHANNELS).map(([name, id]) => [id, { name }]),
  ),
};
export const TEAM = "ice-owls";
/** How the scenes' people type every name; a test puts a hostile one here. */
export const typing = {
  as: (words: string) => words,
  text: (words: string) => words,
};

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
        "INSERT INTO teams (id, name, label_color, jerseys, channel_id, channel_confirmed_at) VALUES (?, ?, '#7fd6f7', ?, ?, 1)",
        TEAM,
        typing.as("Ice Owls"),
        // Light blue over the club's navy.
        JSON.stringify({
          jerseyColors: {
            home: { primary: "#7fd6f7", secondary: "#0d2744" },
            away: { primary: "#f1f6f8", secondary: "#12304f" },
          },
          loginJersey: "app",
        }),
        CHANNELS["ice-owls"],
      );
      crest(sql, TEAM, CRESTS["ice-owls"] as string);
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
          typing.as(name),
          number,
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
    team = TEAM,
  } = {}): Add =>
  (bench) =>
    bench.inServer((core, sql) => {
      const [date, time] = at.split("T");
      sql.exec(
        "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, rink, jersey, kind, source, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'America/Los_Angeles', ?, ?, ?, ?, ?, ?, 'manual', 'scheduled', 0, 0)",
        id,
        team,
        clock(at),
        clock(at) + 75 * 60,
        date,
        time,
        typing.as(opponent),
        typing.as(rink),
        jersey,
        kind,
      );
      const sign = opponent.toLowerCase().replaceAll(" ", "-");
      const png = (CRESTS as Record<string, string>)[sign];
      if (png) crest(sql, sign, png);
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
    reserved = { Hollander: "radius-1_2", Germaine: "radius-5_8" },
    config,
  }: {
    reserved?: Partial<Record<Person, string>>;
    /** Set before the post goes out: who may book, and when. */
    config?: Record<string, unknown>;
  } = {}): Add =>
  async (bench) => {
    await bench.command(
      "sharpen",
      [
        { name: "date", type: 3, value: "2026-12-17" },
        { name: "time", type: 3, value: "20:00" },
        {
          name: "description",
          type: 3,
          value: typing.text("Ice Owls vs Northshore"),
        },
        { name: "slots", type: 4, value: 5 },
        { name: "post_days_before", type: 4, value: 2 },
      ],
      "Hollander",
      "sharpening",
      "32",
    );
    if (config)
      await bench.inServer((_, sql) => {
        sql.exec(
          "UPDATE sessions SET config = json_patch(config, ?)",
          JSON.stringify(config),
        );
        // The post went out with the command; it is written again from what stands now.
        sql.exec(
          "UPDATE posts SET revision = revision + 1 WHERE kind = 'session'",
        );
      });
    // Two days ahead of the session, at its own hour.
    bench.at("2026-12-15T20:00");
    await bench.alarm();
    for (const [name, hollow] of Object.entries(reserved)) {
      await skates(name as Person, hollow)(bench);
      await bench.press("sharpen:reserve", name as Person);
      await bench.submit({ hollow }, name as Person);
    }
  };

/** Hans sharpens: the server's sharpener role is his. */
export const sharpener: Add = (bench) =>
  bench.inServer(({ storage }) =>
    storage.kv.put("settings", {
      ...storage.kv.get<object>("settings"),
      operatorRoleId: roles.sharpeners,
    }),
  );

/** A profile with the hollow he skates on. */
export const skates =
  (name: Person, hollow = "radius-1_2"): Add =>
  () =>
    workshop().profileMutation(
      {
        id: PEOPLE[name].id,
        name,
        roles: PEOPLE[name].roles,
        permissions: "0",
      },
      {
        requestId: crypto.randomUUID(),
        action: "profile-save",
        name,
        number: PEOPLE[name].number,
        team: "Independent",
        preferredHollow: hollow,
        currentHollow: hollow,
        currentHollowConfirmed: true,
      },
    );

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
    {
      read = true,
      listedTo,
      listed,
      area = "seattle",
    }: {
      read?: boolean;
      listedTo?: string;
      /** How far single rinks list, where it differs. */
      listed?: Record<string, string>;
      area?: "seattle" | "vancouver";
      /** Followed rinks that have none of these times. */
      follow?: string[];
    } = {},
  ) =>
  async (from: string): Promise<WeekSnapshot> => ({
    from,
    version: `${from}:${JSON.stringify(times)}`,
    sessions: times
      .map((time) => session(time))
      .filter(({ startsAt }) => weekOf(startsAt) === from),
    rinks: PACKS[area].rinks.flatMap(({ id }) =>
      (["stick-puck", "drop-in"] as const).map((kind) => ({
        id,
        kind,
        fetchedAt: read ? Date.now() : null,
        stale: !read,
        listedTo: listed?.[id] ?? listedTo,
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
  ...(kind === "stick-puck" && rink === "kraken" && { surface: "Rink 3" }),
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
    const [times, { area = "seattle", follow = [] } = {}] = what;
    await bench.inServer((_, sql) =>
      saveSpSettings(
        sql,
        {
          area,
          groups: [
            // Vancouver offers neither group.
            ...(area === "seattle"
              ? (["drop-in:45-plus", "drop-in:female"] as const)
              : []),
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
              ...new Set([
                ...times.map(({ rink }) => rink ?? "kraken"),
                ...follow,
              ]),
            ].concat(times.length || follow.length ? [] : ["kraken"]),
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

/** The second club some of its players also skate for: the Barn Owls. */
export const barnOwls: Add = (bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO teams (id, name, label_color) VALUES ('barn-owls', ?, '#c23a2b') ON CONFLICT (id) DO UPDATE SET archived_at = NULL",
      typing.as("Barn Owls"),
    );
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('barn-owls', '100000000000000303', 'test', 0)",
    );
    sql.exec(
      "UPDATE profiles SET roles = ? WHERE person_id = 'Moreau'",
      JSON.stringify([roles.team, "100000000000000303"]),
    );
    // What Discord sends with the press says the same.
    const held = PEOPLE.Moreau.roles;
    PEOPLE.Moreau.roles = [...held, "100000000000000303"];
    bench.undo.push(() => {
      PEOPLE.Moreau.roles = held;
    });
  });

/** The four games after the first: two weeks of the Ice Owls. */
export const season: Add = async (bench) => {
  await game()(bench);
  await game({
    id: "foghawks",
    at: "2026-12-23T21:00",
    opponent: "Fog Hawks",
    rink: "Rink 1",
  })(bench);
  await game({
    id: "practice",
    at: "2026-12-29T20:15",
    opponent: "",
    rink: "Rink 1",
    kind: "practice",
  })(bench);
  await game({
    id: "ducks",
    at: "2027-01-02T19:45",
    opponent: "Puddle Ducks",
    rink: "Rink 1",
  })(bench);
};

/** The drawings' clubs in their own colours. */
const COLOURS: Record<string, string> = {
  northshore: "#17976a",
  "barn-owls": "#c23a2b",
  "fog-hawks": "#2f86a6",
  wolves: "#ff6a33",
};
const REAL_TEAMS = { "ice-owls": true, "barn-owls": true };
/** A club's logo on its team; a club that is only an opponent gets a team kept for its sign. */
function crest(sql: SqlStorage, id: string, png: string) {
  sql.exec(
    "INSERT OR IGNORE INTO logo_images (hash, bytes, content_type, created_at) VALUES (?, ?, 'image/png', 0)",
    id,
    Uint8Array.from(atob(png), (c) => c.charCodeAt(0)),
  );
  const name = id
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
  sql.exec(
    "INSERT OR IGNORE INTO teams (id, name, label_color, archived_at) VALUES (?, ?, ?, 1)",
    id,
    typing.as(name),
    COLOURS[id] ?? "#7fd6f7",
  );
  sql.exec(
    "UPDATE teams SET logo_source = 'upload', upload_image = ? WHERE id = ?",
    id,
    id,
  );
  // The preview answers the address of an opponent's logo with its crest, by its place in the list.
  if (!(id in REAL_TEAMS))
    sql.exec(
      "UPDATE teams SET logo_emoji_id = ?, logo_emoji_name = 'crest' WHERE id = ?",
      `1000000000000000${String(Object.keys(CRESTS).indexOf(id)).padStart(2, "0")}`,
      id,
    );
  sql.exec(
    "UPDATE games SET opponent_team_id = ? WHERE opponent = ?",
    id,
    typing.as(name),
  );
}

/** The drawings' crests: ours and the Barn Owls' as their logos, and each opponent's on a team kept only for its sign. */
export const crests: Add = (bench) =>
  bench.inServer((_, sql) => {
    for (const [id, png] of Object.entries(CRESTS)) crest(sql, id, png);
  });

/** Where the drawings' skaters play: Hollander, Germaine and Jonesy up front, Dolo on defense, Goldberg in goal. */
export const positions: Add = (bench) =>
  bench.inServer((_, sql) => {
    for (const [person, played] of [
      ["Moreau", "W"],
      ["Hollander", "W"],
      ["Germaine", "W"],
      ["Jonesy", "C"],
      ["Dolo", "D"],
    ])
      for (const position of ["C", "W", "D"])
        sql.exec(
          "INSERT INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES (?, ?, ?, 'self', 'test', 0)",
          person,
          position,
          position === played ? 1 : null,
        );
    sql.exec(
      "INSERT INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at) VALUES ('Goldberg', '', 'goalie', 'self', 'test', 0)",
    );
  });

/** The published lineup of a game: Moreau on Line 2 between Germaine and Jonesy, and the beer is his. */
export const lineup =
  (gameId = "northshore"): Add =>
  (bench) =>
    bench.inServer((_, sql) => {
      const slots = [
        ["L2W1", "Germaine", "W"],
        ["L2C", "Moreau", "C"],
        ["L2W2", "Jonesy", "W"],
      ].map(([slot, personId, position]) => ({
        slot,
        personId,
        position,
        line: 2,
      }));
      sql.exec(
        "INSERT INTO rosters (game_id, state, published_slots, published_at, publishes, updated_at) VALUES (?, 'published', ?, unixepoch(?), 1, 0)",
        gameId,
        JSON.stringify(slots),
        "2026-12-15T20:00:00Z",
      );
      sql.exec(
        "INSERT OR IGNORE INTO team_duty_own (team_id) SELECT team_id FROM games WHERE id = ?",
        gameId,
      );
      sql.exec(
        "INSERT OR IGNORE INTO team_duties (team_id, duty) SELECT team_id, 'beer' FROM games WHERE id = ?",
        gameId,
      );
      sql.exec(
        "INSERT INTO game_duties (game_id, duty, person_id, set_by, set_at) VALUES (?, 'beer', 'Moreau', 'Hollander', unixepoch(?))",
        gameId,
        "2026-12-12T20:00:00Z",
      );
    });

/** Sunday the 20th with the Puddle Ducks: their Captain asked and Moreau said yes. */
export const subSpot: Add = async (bench) => {
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name, label_color) VALUES ('puddle-ducks', 'Puddle Ducks', '#ffd23f')",
    );
  });
  await game({
    id: "ducks-sub",
    at: "2026-12-20T18:00",
    opponent: "Wolves",
    rink: "Rink 1",
    team: "puddle-ducks",
  })(bench);
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO sub_asks (id, game_id, kind, position, mode, state, started_by, started_at) VALUES ('ask', 'ducks-sub', 'skater', 'W', 'all', 'filled', 'test', 0)",
    );
    sql.exec(
      "INSERT INTO sub_ask_people (ask_id, person_id, seq, state) VALUES ('ask', 'Moreau', 0, 'accepted')",
    );
  });
};

/** Moreau's season as drawn: 9 goals and 7 assists in 11 games, second in points to Germaine. */
export const sheets: Add = async (bench) => {
  for (let night = 1; night <= 11; night += 1) {
    const id = `past-${night}`;
    await game({
      id,
      at: `2026-10-${String(night).padStart(2, "0")}T20:00`,
      opponent: "Harbour Seals",
      rink: "Rink 1",
    })(bench);
    await bench.inServer((_, sql) => {
      for (const [person, goals, assists] of [
        ["Moreau", night <= 9 ? 1 : 0, night <= 7 ? 1 : 0],
        ["Germaine", 2, 1],
      ] as const)
        sql.exec(
          `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, person_id,
             sheet_name, goals, assists, pim, goalie, source, sheet_hash, fetched_at)
           VALUES ('team', 'ice-owls', ?, ?, 'ice-owls', ?, ?, ?, ?, 0, 0, 'upload', 'h', 0)`,
          id,
          person,
          person,
          person,
          goals,
          assists,
        );
    });
  }
};

/** What happened around the drawn Wednesday: a moved game, and before Monday a duty and a game called off. */
export const changed: Add = async (bench) => {
  await game({
    id: "called-off",
    at: "2026-12-18T20:00",
    opponent: "Wolves",
    rink: "Rink 1",
  })(bench);
  await bench.inServer((_, sql) => {
    const at = (when: string) => Date.parse(when) / 1000;
    sql.exec("UPDATE games SET status = 'cancelled' WHERE id = 'called-off'");
    sql.exec(
      "INSERT INTO game_changes (game_id, at, source, field, before, after) VALUES ('called-off', ?, 'person', 'status', 'scheduled', 'cancelled')",
      at("2026-12-09T20:00:00Z"),
    );
    sql.exec(
      "UPDATE games SET previous_starts_at = starts_at - 1800, moved_at = ? WHERE id = 'foghawks'",
      at("2026-12-15T21:00:00Z"),
    );
    sql.exec(
      "UPDATE game_duties SET set_at = ? WHERE person_id = 'Moreau'",
      at("2026-12-12T20:00:00Z"),
    );
    sql.exec(
      "INSERT INTO duty_optins (team_id, person_id, duty, at) VALUES ('ice-owls', 'Moreau', 'beer', 0), ('ice-owls', 'Moreau', 'pucks', 0)",
    );
    sql.exec("UPDATE people SET number = '18' WHERE id = 'Moreau'");
    sql.exec(
      "UPDATE profiles SET preferred_hollow = '1/2' WHERE discord_id = ?",
      PEOPLE.Moreau.id,
    );
  });
  await bench.inServer((core) => {
    core.storage.kv.put(
      `changes:${PEOPLE.Moreau.id}`,
      Date.parse("2026-12-14T20:00:00Z") / 1000,
    );
    core.storage.kv.put(`views:${PEOPLE.Moreau.id}`, ["stats", "sub-prefs"]);
  });
};

/** A game changed as an edit on the dashboard changes it; nothing is sent until the alarm. */
export const changeGame =
  (
    id: string,
    {
      at,
      rink,
      status = "scheduled",
    }: { at?: string; rink?: string; status?: string },
  ): Add =>
  (bench) =>
    bench.inServer((_, sql) => {
      const before = sql.exec("SELECT * FROM games WHERE id = ?", id).one();
      const starts = at ? clock(at) : Number(before.starts_at);
      const [date, time] = at?.split("T") ?? [
        before.local_date,
        before.local_time,
      ];
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ?, local_date = ?, local_time = ?, rink = ?, status = ? WHERE id = ?",
        starts,
        starts + 75 * 60,
        date,
        time,
        rink ?? before.rink,
        status,
        id,
      );
      const now = Math.floor(Date.now() / 1000);
      // The ticket reads its "Was" line from what a real edit records.
      const record = (field: string, was: unknown, is: unknown) =>
        sql.exec(
          "INSERT INTO game_changes (game_id, at, source, field, before, after) VALUES (?, ?, 'person', ?, ?, ?)",
          id,
          now,
          field,
          String(was),
          String(is),
        );
      if (starts !== Number(before.starts_at))
        record("time", before.starts_at, starts);
      if (rink !== undefined && rink !== before.rink)
        record("rink", before.rink, rink);
      // Another date starts the answers again.
      if (date !== before.local_date) requestReconfirm(sql, id);
      if (starts !== Number(before.starts_at))
        sql.exec(
          "UPDATE games SET previous_starts_at = ?, moved_at = ? WHERE id = ?",
          before.starts_at,
          now,
          id,
        );
      onChanged(sql, id, before as never, now);
    });

/** These people take no direct messages. */
export const closed =
  (...people: Person[]): Add =>
  (bench) =>
    bench.inServer((_, sql) => {
      for (const name of people)
        sql.exec(
          "INSERT OR REPLACE INTO dm_channels (user_id, channel_id, blocked_at, checked_at) VALUES (?, NULL, 1, 1)",
          PEOPLE[name].id,
        );
    });
