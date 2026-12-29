import { PACKS, rinkSource } from "../../src/stick-puck/packs/index";
import { sessionKey } from "../../src/stick-puck/types";
import { type Bench, clock, type Out, stored } from "./bench";
import {
  club,
  game,
  type IceTime,
  iceTimes,
  type Person,
  relist,
  sharpening,
  skates,
} from "./club";
import type { Scene } from "./scene";

const SUNDAY = "2026-12-13T18:00";
const THURSDAY = "2026-12-17T17:40";
type Listing = NonNullable<Parameters<typeof iceTimes>[1]>;

const ice = (day: number, hour: string, rest: Partial<IceTime> = {}) => ({
  at: `2026-12-${day}T${hour}`,
  left: 12,
  ...rest,
});
const at = (rink: string, times: IceTime[]) =>
  times.map((time) => ({ ...time, rink }));
const kirkland = (times: IceTime[]) => at("snoking-kirkland", times);
const renton = (times: IceTime[]) => at("snoking-renton", times);
const lynnwood = (times: IceTime[]) => at("lynnwood", times);

/** Three rinks on Thursday, one whose ice is over and one with none at all. */
const WEEK: IceTime[] = [
  ice(15, "12:00"),
  ice(17, "20:45"),
  ice(19, "12:30", { going: ["Jonesy", "Moreau", "Dunlop"] }),
  ice(19, "19:15", { going: ["Hollander", "Germaine"] }),
  ...kirkland([
    ice(18, "06:00"),
    ice(18, "12:15"),
    ice(18, "18:30"),
    ice(19, "19:30", { going: ["Conway"] }),
    ice(20, "06:00"),
    ice(20, "09:30"),
    ice(20, "12:00"),
  ]),
  ...renton([ice(20, "17:15")]),
  ...lynnwood([ice(15, "06:00", { going: ["Moreau"] })]),
];
const WEEK_LISTING: Listing = { follow: ["everett"] };
const SATURDAY: IceTime[] = [
  ice(19, "06:00"),
  ice(19, "09:30", { going: ["Hollander"] }),
  ice(19, "12:30", { going: ["Jonesy", "Moreau", "Dunlop"] }),
  ice(19, "15:15"),
  ice(19, "20:45", { going: ["Germaine", "Conway"] }),
  ...kirkland([ice(19, "07:00"), ice(19, "19:30")]),
  ...renton([ice(19, "12:00")]),
];
const ONE_LEFT: IceTime[] = [
  ...renton([ice(15, "12:00"), ice(20, "17:15")]),
  ...lynnwood([ice(16, "06:00", { going: ["Moreau"] })]),
];
const DONE: IceTime[] = [
  ice(15, "12:00", { going: ["Moreau", "Hollander", "Germaine"] }),
  ...kirkland([ice(18, "06:00", { going: ["Jonesy", "Dunlop"] })]),
  ...renton([ice(19, "17:15", { going: ["Conway"] })]),
];
const FULL_AND_UNLISTED: IceTime[] = [
  ice(17, "20:45"),
  ice(19, "12:30", { going: ["Hollander", "Germaine"] }),
  ...kirkland([ice(18, "12:15", { left: 0 }), ice(19, "19:30", { left: 0 })]),
  ...lynnwood([ice(15, "06:00")]),
];
const SOME_LISTED: Listing = {
  follow: ["snoking-renton", "everett", "kent-valley"],
  listed: {
    "snoking-renton": "2026-12-13",
    "kent-valley": "2026-12-17",
  },
};

const drop = (day: number, hour: string, rest: Partial<IceTime> = {}) =>
  ice(day, hour, { kind: "drop-in", goalies: 1, ...rest });
const GOALIE: IceTime[] = [
  drop(17, "21:15", { going: ["Hollander", "Germaine", "Jonesy"], goalies: 2 }),
  drop(18, "11:30"),
  drop(19, "16:00", { going: ["Dunlop", "Conway"], goal: ["Goldberg"] }),
  drop(20, "19:00", { left: 0, goalies: 2 }),
  ...kirkland([
    drop(18, "06:00", { going: ["Moreau"], goalies: 2 }),
    drop(19, "20:30"),
  ]),
];
const named = (
  day: number,
  hour: string,
  rest: Partial<IceTime> & { rink?: string },
) => drop(day, hour, { rink: "lynnwood", ...rest });
const NAMED: IceTime[] = [
  named(17, "21:45", {
    group: "named",
    name: "Novice",
    going: ["Dunlop"],
    goalies: 2,
  }),
  named(18, "12:00", { group: "named", name: "Lunch hockey", goalies: 0 }),
  named(19, "16:00", {
    group: "named",
    name: "Open",
    going: ["Hollander", "Germaine"],
    goal: ["Goldberg"],
  }),
  named(19, "20:30", { group: "45-plus", goalies: 2 }),
  named(20, "10:00", {
    group: "female",
    name: "Women's",
    left: 0,
    goalies: 0,
  }),
  ...kirkland([
    drop(18, "06:00", {
      group: "named",
      name: "Early bird",
      left: 0,
      goalies: 2,
    }),
    drop(19, "20:30", { group: "45-plus" }),
  ]),
];

/** Vancouver's first 22 rinks with Stick and Puck, the club on three of them. */
const HOURS = ["06:00", "09:30", "12:00", "15:15", "20:45"];
const GOING: Record<number, Person[]> = {
  0: ["Hollander", "Germaine"],
  5: ["Jonesy"],
  12: ["Moreau", "Dunlop", "Conway"],
};
const VANCOUVER: IceTime[] = PACKS.vancouver.rinks
  .filter((rink) => rinkSource(rink, "stick-puck"))
  .slice(0, 22)
  .flatMap(({ id }, n) =>
    at(
      id,
      Array.from({ length: 1 + (n % 3) }, (_, i) =>
        ice(18 + ((n + i) % 3), HOURS[(n + 2 * i) % HOURS.length] as string, {
          ...(i === 0 && GOING[n] && { going: GOING[n] }),
        }),
      ),
    ),
  );

/** The post as it stands at this hour, after Sunday's. */
const when =
  (hour: string) =>
  async (bench: Bench): Promise<undefined> => {
    bench.at(hour);
    await bench.alarm();
  };
const post = (
  title: string,
  times: IceTime[],
  hour = THURSDAY,
  listing?: Listing,
): Scene => ({
  page: "04",
  title,
  ...stored(club(SUNDAY, iceTimes(times, listing)), when(hour)),
});
/** What a press on the post answers, Thursday at 5:40 PM. */
const pressed = (
  title: string,
  times: IceTime[],
  act: Parameters<typeof stored>[1],
  listing?: Listing,
): Scene => ({
  page: "04",
  title,
  ...stored(club(SUNDAY, iceTimes(times, listing)), async (bench) => {
    await when(THURSDAY)(bench);
    return act(bench);
  }),
});

/** One rink's week, where a press on the post opens its list at once. */
const ONE_RINK: IceTime[] = [
  ice(15, "12:00"),
  ice(16, "20:45", { going: ["Jonesy"] }),
  ice(17, "20:45"),
  ice(18, "12:00"),
  ice(19, "07:15", { left: 0 }),
  ice(19, "12:30", { left: 5, going: ["Hollander", "Germaine", "Jonesy"] }),
  ice(20, "09:00"),
  ice(20, "18:15"),
];
const key = (hour: string) =>
  sessionKey({ rinkId: "kraken", surface: "Rink 3", startsAt: clock(hour) });
const TONIGHT = key("2026-12-17T20:45");
const SAT = key("2026-12-19T12:30");
const open = (bench: Bench) => bench.press("sp:ice-going");
/** The private answer: the post is edited as well, at times after it. */
const mine = (bench: Bench): Out | undefined =>
  bench.out.findLast(({ reader }) => reader);
const choose =
  (...keys: string[]) =>
  async (bench: Bench) => {
    await open(bench);
    await bench.press("sp:going-pick", "Moreau", keys);
    return mine(bench);
  };
const MANY = [18, 19, 20].flatMap((day) =>
  [...HOURS, "07:15", "10:45", "13:30", "17:00", "19:15"].map((hour) =>
    ice(day, hour),
  ),
);
/** Rinks with ice all day long, 60 times in all. */
const BUSY: IceTime[] = [
  ...MANY,
  ...renton(
    [17, 18, 19, 20].flatMap((day) =>
      ["06:15", "07:30", "11:45", "13:00", "21:30"].map((hour) =>
        ice(day, hour, hour === "21:30" ? { going: ["Moreau"] } : {}),
      ),
    ),
  ),
  ...kirkland(
    [17, 18, 20].flatMap((day) =>
      ["10:15", "12:15", "20:00"].map((hour) => ice(day, hour)),
    ),
  ),
  ...lynnwood([ice(19, "06:00")]),
];
const DROP_ONE: IceTime[] = GOALIE.filter((time) => !time.rink).concat(
  drop(15, "11:30", { going: ["Jonesy"] }),
);

const scenes: Scene[] = [
  {
    page: "04",
    title: "Reserve a slot",
    ...stored(
      club(
        "2026-12-15T18:00",
        game({ rink: "Iceplex, Rink 2" }),
        sharpening(),
        skates("Moreau"),
      ),
      async (bench) => {
        bench.at("2026-12-17T10:06");
        await bench.press("sharpen:reserve");
      },
    ),
  },
  post("A week of ice for every rink", WEEK, THURSDAY, WEEK_LISTING),
  post("Several times on one day", SATURDAY, "2026-12-19T05:10", WEEK_LISTING),
  post("Ice all day long", BUSY, THURSDAY, WEEK_LISTING),
  post("One rink, one time left", ONE_LEFT, "2026-12-20T10:00"),
  post("Done for the week", DONE, "2026-12-20T17:30"),
  post(
    "Nobody going yet",
    WEEK.map(({ going: _, ...time }) => time),
    SUNDAY,
    WEEK_LISTING,
  ),
  post("Full and not listed rinks", FULL_AND_UNLISTED, THURSDAY, SOME_LISTED),
  post("Drop-in, goalie needed", GOALIE),
  post("Drop-in, names and groups", NAMED),
  {
    page: "04",
    title: "Desktop, both kinds in one channel",
    ...stored(
      club(SUNDAY, iceTimes([...WEEK, ...GOALIE], WEEK_LISTING)),
      async (bench) => {
        await when(THURSDAY)(bench);
        return bench.out
          .filter(({ reader, message }) => !reader && message)
          .slice(-2);
      },
    ),
  },
  post("Vancouver, 22 rinks", VANCOUVER, THURSDAY, { area: "vancouver" }),
  pressed("Which rink?", WEEK, open, WEEK_LISTING),
  pressed(
    "One rink's list",
    WEEK,
    async (bench) => {
      await open(bench);
      return bench.press("sp:ice-going-rink", "Moreau", ["kraken"]);
    },
    WEEK_LISTING,
  ),
  pressed("I went: the past times", ONE_RINK, async (bench) =>
    bench.press("sp:ice-went"),
  ),
  pressed("I went", ONE_RINK, async (bench) => {
    await bench.press("sp:ice-went");
    await bench.press("sp:going-went", "Moreau", [key("2026-12-16T20:45")]);
    return mine(bench);
  }),
  pressed("One time", ONE_RINK, choose(SAT)),
  pressed("Two times", ONE_RINK, choose(TONIGHT, SAT)),
  pressed("Not going", ONE_RINK, async (bench) => {
    await choose(SAT)(bench);
    await bench.press("sp:off");
    return mine(bench);
  }),
  pressed("The same times again", ONE_RINK, async (bench) => {
    await choose(TONIGHT, SAT)(bench);
    return choose(TONIGHT, SAT)(bench);
  }),
  pressed("Drop-in, as a skater or in goal", DROP_ONE, (bench) =>
    bench.press("sp:ice-going"),
  ),
  pressed("Drop-in, the week's past times", DROP_ONE, (bench) =>
    bench.press("sp:ice-went"),
  ),
  pressed("More than 25 times: the day first", MANY, open),
  pressed("Full in the meantime", ONE_RINK, async (bench) => {
    await open(bench);
    relist(
      bench,
      ONE_RINK.map((time) => ({ ...time, left: 0 })),
    );
    await when("2026-12-17T18:40")(bench);
    return bench.press("sp:going-pick", "Moreau", [TONIGHT]);
  }),
  pressed("Too late", ONE_RINK, async (bench) => {
    await open(bench);
    bench.at("2026-12-17T20:52");
    return bench.press("sp:going-pick", "Moreau", [TONIGHT]);
  }),
  pressed("The arena does not answer", ONE_RINK, async (bench) => {
    relist(bench, [], { read: false });
    await bench.inServer((_, sql) => sql.exec("DELETE FROM sp_weeks"));
    return open(bench);
  }),
  pressed("A list left open too long", ONE_RINK, choose("gone")),
];
export default scenes;
