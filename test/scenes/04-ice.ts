import { sessionKey } from "../../src/stick-puck/types";
import { expectLogs } from "../setup";
import { fakeRinks } from "../stick-puck-fixtures";
import { type Bench, clock, stored } from "./bench";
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
const listed = {
  lockerRooms: "5 and 6",
  posting: { fullGear: true, bringPucks: true },
} as const;
const ice = (day: number, hour: string, rest: Partial<IceTime> = {}) => ({
  at: `2026-12-${day}T${hour}`,
  ...listed,
  ...rest,
});

const FRESH: IceTime[] = [
  ice(14, "06:00", { left: 18 }),
  ice(15, "12:00", { left: 15 }),
  ice(16, "20:45", { left: 11 }),
  ice(17, "06:00", { left: 9 }),
  ice(17, "20:45", { left: 6 }),
  ice(18, "12:00", { left: 14 }),
  ice(19, "07:15", { left: 12 }),
  ice(19, "12:30", { left: 20 }),
  ice(20, "09:00", { left: 16 }),
  ice(20, "18:15", { left: 16 }),
];
const THREE: Person[] = ["Hollander", "Germaine", "Jonesy"];
/** The week on Thursday: with who goes Saturday at 12:30 PM, and how many spots it has left. */
const week = (going: Person[], left = 5): IceTime[] => [
  ...FRESH.slice(0, 5),
  ice(18, "12:00", { left: 14 }),
  ice(19, "07:15", { left: 0 }),
  ice(19, "12:30", { left, ...(going.length && { going }) }),
  ice(20, "09:00", { left: 0 }),
  ice(20, "18:15", { left: 0 }),
];
const NEXT: IceTime[] = [
  ice(21, "06:00"),
  ice(22, "12:00"),
  ice(23, "20:45"),
  ice(24, "07:00"),
  ice(26, "12:30"),
  ice(27, "09:00"),
  ice(27, "18:15"),
].map((time) => ({ ...time, left: 20 }));
const drop = (day: number, hour: string, left?: number, goalies?: number) => ({
  at: `2026-12-${day}T${hour}`,
  kind: "drop-in" as const,
  left,
  goalies,
});
const DROP: IceTime[] = [
  drop(15, "11:30", 9, 1),
  drop(16, "21:15", 4, 1),
  drop(17, "11:30", 8, 1),
  drop(18, "06:00", 0, 1),
  drop(18, "21:15", 10, 0),
  { ...drop(19, "16:00", 6, 2), going: THREE },
  drop(20, "19:00", 12, 1),
];
/** The named drop-ins of another arena. */
const named = (
  day: number,
  hour: string,
  left: number,
  goalies: number,
  rest: Partial<IceTime>,
): IceTime => ({
  ...drop(day, hour, left, goalies),
  rink: "lynnwood",
  ...rest,
});
const NAMED: IceTime[] = [
  named(17, "21:45", 7, 1, { group: "named", name: "Novice" }),
  named(18, "12:00", 3, 0, {
    group: "named",
    name: "Lunch hockey",
    going: ["Dunlop"],
  }),
  named(19, "20:30", 11, 2, { group: "45-plus" }),
  named(20, "10:00", 0, 0, { group: "female", name: "Women's" }),
];
const MANY = [14, 15, 16, 17, 18, 19, 20].flatMap((day) =>
  ["06:00", "09:30", "12:00", "15:15", "20:45"].map((hour) => ({
    at: `2026-12-${day}T${hour}`,
    left: 3 + ((day * Number(hour.slice(0, 2))) % 17),
  })),
);

/** The post as it stands at this hour, after Sunday's. */
const at =
  (hour: string) =>
  async (bench: Bench): Promise<undefined> => {
    bench.at(hour);
    await bench.alarm();
  };
const post = (title: string, times: IceTime[], hour = THURSDAY): Scene => ({
  page: "04",
  title,
  ...stored(club(SUNDAY, iceTimes(times)), at(hour)),
});
/** What a press on the post answers, Thursday at 5:40 PM. */
const pressed = (
  title: string,
  times: IceTime[],
  act: Parameters<typeof stored>[1],
): Scene => ({
  page: "04",
  title,
  ...stored(club(SUNDAY, iceTimes(times)), async (bench) => {
    await at(THURSDAY)(bench);
    return act(bench);
  }),
});
const key = (hour: string) =>
  sessionKey({ rinkId: "kraken", surface: "Rink 3", startsAt: clock(hour) });
/** The id of the newest button that begins like this, to press it after the post has moved on. */
const button = (bench: Bench, start: string) =>
  JSON.stringify(bench.out.at(-1)?.message).match(
    new RegExp(`${start}:[^"]+`),
  )?.[0] ?? start;

const both = week(THREE);
const TONIGHT_AND_SATURDAY = [key("2026-12-17T20:45"), key("2026-12-19T12:30")];
const choose = async (bench: Bench) => {
  await bench.press("sp:going");
  return bench.press("sp:going-pick", "Moreau", TONIGHT_AND_SATURDAY);
};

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
  post("Three from the club, one time", both),
  {
    page: "04",
    title: "Sunday 6:00 PM, new",
    ...stored(club(SUNDAY, iceTimes(FRESH)), async () => {}),
  },
  post("Nobody going yet", week([])),
  post(
    "Every time is full",
    week([]).map((time) =>
      time.at < "2026-12-17T17" ? time : { ...time, left: 0 },
    ),
  ),
  post(
    "Saturday, the last spot is gone",
    week([...THREE, "Moreau"], 0),
    "2026-12-19T09:10",
  ),
  {
    page: "04",
    title: "Sunday 6:00 PM, the next week stands alone",
    ...stored(
      club(SUNDAY, iceTimes([...FRESH, ...NEXT])),
      at("2026-12-20T18:00"),
    ),
  },
  {
    page: "04",
    title: "Over, and the next week is late",
    ...stored(
      club(SUNDAY, iceTimes(week([...THREE, "Moreau"], 0))),
      async (bench) => {
        expectLogs("module_tick_failed");
        bench.rinks = fakeRinks({
          week: async () => {
            throw new Error("No answer");
          },
        });
        await at("2026-12-20T21:00")(bench);
      },
    ),
  },
  post("Three skaters, no goalie", DROP),
  post(
    "Goldberg is in goal",
    DROP.map((time) =>
      time.going ? { ...time, goalies: 1, goal: ["Goldberg"] } : time,
    ),
    "2026-12-17T18:10",
  ),
  post("Named drop-ins, another arena", NAMED),
  post("Stick and Puck: Desktop", both),
  {
    page: "04",
    title: "Desktop, both kinds in one channel",
    ...stored(club(SUNDAY, iceTimes([...both, ...DROP])), async (bench) => {
      await at(THURSDAY)(bench);
      return bench.out
        .filter(({ reader, message }) => !reader && message)
        .slice(-2);
    }),
  },
  post(
    "An arena that shows no spots",
    DROP.map(({ left: _, goalies: __, ...time }) => time),
  ),
  {
    page: "04",
    title: "Not listed yet",
    ...stored(
      club(SUNDAY, iceTimes([], { listedTo: "2026-12-13" })),
      async () => {},
    ),
  },
  {
    page: "04",
    title: "Nothing this week",
    ...stored(club(SUNDAY, iceTimes([])), async () => {}),
  },
  {
    page: "04",
    title: "A schedule nobody can read",
    // An unread week waits out the late window before it says so.
    ...stored(
      club(SUNDAY, iceTimes([], { read: false })),
      at("2026-12-13T18:20"),
    ),
  },
  {
    page: "04",
    title: "Listed only through Thursday",
    ...stored(
      club(SUNDAY, iceTimes(FRESH.slice(0, 5), { listedTo: "2026-12-17" })),
      async () => {},
    ),
  },
  {
    page: "04",
    title: "A week of 35 times: a line a day",
    ...stored(club(SUNDAY, iceTimes(MANY)), async () => {}),
  },
  pressed("One press", both, (bench) => bench.press("sp:go")),
  pressed("Another time", both, async (bench) => {
    await choose(bench);
    return bench.press("sp:going");
  }),
  pressed("Two of them", both, choose),
  pressed("Not going", both, async (bench) => {
    await bench.press("sp:go");
    return bench.press("sp:off");
  }),
  pressed("Drop-in, as a skater or in goal", DROP, async (bench) => {
    await bench.press("sp:go");
    return bench.press("sp:dropin");
  }),
  {
    page: "04",
    title: "More than 25 times: the day first",
    ...stored(club(SUNDAY, iceTimes(MANY)), (bench) => bench.press("sp:going")),
  },
  pressed("Full in the meantime", both, async (bench) => {
    const go = button(bench, "sp:go");
    relist(bench, week(THREE, 0));
    await at("2026-12-17T18:40")(bench);
    return bench.press(go);
  }),
  pressed("Too late", week([]), async (bench) => {
    bench.at("2026-12-17T20:52");
    return bench.press("sp:go");
  }),
  {
    page: "04",
    title: "An old post",
    ...stored(club(SUNDAY, iceTimes([...FRESH, ...NEXT])), async (bench) => {
      const old = button(bench, "sp:going");
      await at("2026-12-20T18:00")(bench);
      bench.at("2026-12-21T17:40");
      return bench.press(old);
    }),
  },
  pressed("The arena does not answer", both, async (bench) => {
    const go = button(bench, "sp:go");
    relist(bench, [], { read: false });
    await bench.inServer((_, sql) => sql.exec("DELETE FROM sp_weeks"));
    return bench.press(go);
  }),
  pressed("A list left open too long", both, async (bench) => {
    await bench.press("sp:going");
    return bench.press("sp:going-pick", "Moreau", ["gone"]);
  }),
  pressed("The same times again", both, async (bench) => {
    await choose(bench);
    return choose(bench);
  }),
  // A time that has begun: who went, on the post and in the list.
  post(
    "Two went tonight",
    both.map((time) =>
      time.at === "2026-12-17T20:45"
        ? { ...time, going: ["Hollander", "Jonesy"] }
        : time,
    ),
    "2026-12-17T21:10",
  ),
  pressed("I went", both, async (bench) => {
    await at("2026-12-17T21:10")(bench);
    await bench.press("sp:went");
    // The private answer: the post is edited as well, at times after it.
    return bench.out.findLast(({ reader }) => reader);
  }),
  pressed("The week's past times", both, async (bench) => {
    await at("2026-12-17T21:10")(bench);
    await bench.press("sp:went");
    return bench.press("sp:going");
  }),
  pressed("Drop-in, the week's past times", DROP, async (bench) => {
    await at("2026-12-17T21:10")(bench);
    await bench.press("sp:went");
    return bench.press("sp:dropin-past");
  }),
  pressed("Drop-in, what is ahead once some are over", DROP, async (bench) => {
    await at("2026-12-17T21:10")(bench);
    return bench.press("sp:dropin");
  }),
];
export default scenes;
