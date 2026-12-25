/** A game cancelled, postponed, dated anew or moved: what each player gets and what the channel shows. */

import { movedManyKey } from "../../src/team/nudges";
import { type Bench, type Out, stored } from "./bench";
import {
  answers,
  CHANNELS,
  changeGame,
  closed,
  club,
  crests,
  game,
  PEOPLE,
  type Person,
} from "./club";
import type { Scene } from "./scene";

const IN = [
  "Moreau",
  "Germaine",
  "Jonesy",
  "Hollander",
  "Dunlop",
  "Conway",
  "Dolo",
  "Shoresy",
  "Hitch",
  "Goldberg",
] as const;
const yes = (id: string) =>
  answers(Object.fromEntries(IN.map((name) => [name, "in"])), id);
const fogHawks = game({
  id: "hawks",
  at: "2026-12-23T21:00",
  opponent: "Fog Hawks",
  rink: "Rink 1",
});
const ducks = game({
  id: "ducks",
  at: "2027-01-02T19:45",
  opponent: "Puddle Ducks",
  rink: "Rink 1",
});

/** The cards are up and the team has said in. */
const up = (...adds: Parameters<typeof club>[1][]) =>
  club(
    "2026-12-10T09:00",
    game(),
    crests,
    async (bench) => {
      await bench.alarm();
      bench.at("2026-12-10T18:10");
      await bench.alarm();
    },
    yes("northshore"),
    ...adds,
  );

/** Every message of a channel as it stands now, oldest first. */
const channel = (bench: Bench): Out[] => [
  ...new Map(
    bench.out
      .filter((out) => out.channel === CHANNELS["ice-owls"])
      .map((out) => [out.id, out]),
  ).values(),
];
/** The last direct message to this player. */
const direct = (bench: Bench, reader: Person = "Moreau") =>
  bench.out.findLast((out) => out.reader === reader);

const change = async (
  bench: Bench,
  at: string,
  add: ReturnType<typeof changeGame>,
) => {
  bench.at(at);
  await add(bench);
  await bench.alarm();
  await bench.alarm();
};

const moved = changeGame("northshore", { at: "2026-12-17T22:15" });
const cancelled = changeGame("northshore", { status: "cancelled" });
const postponed = changeGame("northshore", { status: "postponed" });

const scenes: Scene[] = [
  {
    page: "01",
    title: "Cancelled: What each player gets",
    ...stored(up(fogHawks), async (bench) => {
      await change(bench, "2026-12-17T14:10", cancelled);
      return direct(bench);
    }),
  },
  {
    page: "01",
    title: "Cancelled: The channel",
    ...stored(up(fogHawks, closed("Shoresy", "Hitch")), async (bench) => {
      await change(bench, "2026-12-17T14:10", cancelled);
      return channel(bench);
    }),
  },
  {
    page: "01",
    title: "Postponed",
    ...stored(up(), async (bench) => {
      await change(bench, "2026-12-11T09:00", postponed);
      return channel(bench);
    }),
  },
  {
    page: "01",
    title: "The new date",
    ...stored(up(), async (bench) => {
      await change(bench, "2026-12-11T09:00", postponed);
      await change(
        bench,
        "2026-12-19T09:00",
        changeGame("northshore", { at: "2026-12-29T21:00" }),
      );
      await bench.alarm();
      return channel(bench);
    }),
  },
  {
    page: "01",
    title: "Moved: What each player gets",
    ...stored(up(), async (bench) => {
      await change(bench, "2026-12-16T17:00", moved);
      return direct(bench);
    }),
  },
  {
    page: "01",
    title: "Moved: The channel",
    ...stored(up(closed("Shoresy", "Hitch")), async (bench) => {
      await change(bench, "2026-12-16T17:00", moved);
      return channel(bench);
    }),
  },
  {
    page: "01",
    title: "Another rink",
    ...stored(up(), async (bench) => {
      await change(
        bench,
        "2026-12-16T09:00",
        changeGame("northshore", { rink: "Rink 4" }),
      );
      return channel(bench);
    }),
  },
  {
    page: "01",
    title: "Several games at once",
    ...stored(
      up(fogHawks, ducks, yes("hawks"), yes("ducks")),
      async (bench) => {
        bench.at("2026-12-16T17:00");
        await moved(bench);
        await changeGame("hawks", { at: "2026-12-23T20:00" })(bench);
        await changeGame("ducks", { at: "2027-01-03T19:45" })(bench);
        // What a schedule upload leaves: one notice for each person, with the list of games beside it.
        await bench.inServer((core, sql) => {
          const games = sql
            .exec<{ id: string; starts_at: number; was: number }>(
              "SELECT id, starts_at, previous_starts_at AS was FROM games ORDER BY starts_at",
            )
            .toArray();
          const [carrier, ...rest] = sql
            .exec<{ id: string }>(
              "SELECT id FROM notices WHERE user_id = ? AND id LIKE '%:moved:%' ORDER BY starts_at",
              PEOPLE.Moreau.id,
            )
            .toArray();
          for (const { id } of rest)
            sql.exec("DELETE FROM notices WHERE id = ?", id);
          core.storage.kv.put(
            movedManyKey(carrier?.id ?? ""),
            games.map((one) => ({
              gameId: one.id,
              startsAt: one.starts_at,
              was: one.was,
              dated: one.id === "ducks",
            })),
          );
        });
        await bench.alarm();
        return direct(bench);
      },
    ),
  },
];

export default scenes;
