// A thumb's whole way, from the press on the server to a case in the learning store and out of it again. The store is
// the lab Worker's own code, on storage of its own.

import {
  env as bindings,
  createExecutionContext,
  runInDurableObject,
} from "cloudflare:test";
import { Temporal } from "@js-temporal/polyfill";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { Ratings } from "../lab/src/index";
import { HoneLab } from "../lab/src/lab";
import type { Env } from "../src/env";
import type { RatingRow } from "../src/team/coaching/rating-row";
import { ratingsDay } from "../src/team/coaching/ratings-send";
import { headKey, recordKey } from "../src/team/coaching/record/form";
import { archivePrefix } from "../src/team/coaching/replays";
import { teamModule } from "../src/team/module";
import madeUp from "./fixtures/record/made-up.json";
import { guildId, namespace, workshop } from "./helpers";
import { db, player, plays, press, seed } from "./hone-ratings-fixture";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => {
  vi.useRealTimers();
  expect(outbound).not.toHaveBeenCalled();
});

/** The film's first second: a minute before the game's job starts. */
const start = player.now - 2 * 86_400 - 60;

/** One look at the store, or one call of its entrypoint. */
const inStore = <T>(fn: (lab: HoneLab, ratings: Ratings) => T) =>
  runInDurableObject(namespace().getByName("lab-stand"), (_, state) => {
    const lab = new HoneLab(state, {} as never);
    const ratings = new Ratings(createExecutionContext(), {
      HONE_LAB: { getByName: () => lab },
    } as never);
    return fn(lab, ratings);
  });
const cases = () => inStore((lab) => lab["cases"]({}));

const env = {
  HONE_RATINGS: {
    put: (server: string, rows: RatingRow[]) =>
      inStore((_, ratings) => ratings.put(server, rows)),
    drop: (server: string, ids: string[]) =>
      inStore((_, ratings) => ratings.drop(server, ids)),
  },
  HONE_SAVER: { getByName: () => ({ filmOver: async () => ({ start }) }) },
  HONE_FILM: (bindings as Env).HONE_FILM,
} as unknown as Parameters<typeof ratingsDay>[1];
const dailyRun = () =>
  runInDurableObject(workshop(), (_, { storage }) =>
    ratingsDay(storage, env, guildId, { halted: false }),
  );
const nextDay = () => vi.setSystemTime(Date.now() + 25 * 3_600_000);

it("takes a thumb to a confirmed case, and takes both back", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: (player.now + 7200) * 1000 });
  const local = Temporal.Instant.fromEpochMilliseconds(start * 1000)
    .toZonedDateTimeISO("America/Los_Angeles")
    .toPlainDateTime()
    .toString({ smallestUnit: "second" });
  await inStore(() => {});
  await runInDurableObject(
    namespace().getByName("lab-stand"),
    (_, { storage }) =>
      void storage.sql.exec(
        `INSERT INTO films (id, game, league, division, season, sheet, starts_at, ends_at, home_id, home, away_id, away,
           purpose, asked_at, basis, adult, state, saved_at, expires_at)
         VALUES ('00000000-0000-4000-8000-000000000001', 'kraken-1', 'kraken', '1', '', 1, ?1, ?1, 11, 'Shoresy''s Six',
           12, 'Hanson Bros', 'training', 0, 'allow-list', 1, 'saved', 0, ?2)`,
        local,
        Date.now() + 700 * 86_400_000,
      ),
  );

  // Our sweater 85, t-a's, on the ice at second 10 of the film's job.
  const prefix = archivePrefix(guildId, "t", "game", true);
  const film = (bindings as Env).HONE_FILM;
  await film.put(headKey(prefix), JSON.stringify(madeUp.head));
  const { make, files } = madeUp.head.parts.paths;
  await film.put(
    recordKey(prefix, "paths", make, 0, files),
    Uint8Array.from(atob(madeUp.files.paths["0"]), (c) => c.charCodeAt(0)),
  );
  // The drawn record has its path 1 around second 10.
  const [first, moment, last] = [60, 100, 200];
  await db((sql) => {
    seed(sql, [[10, "press2", false, 85]]);
    sql.exec(
      "UPDATE hone_jobs SET request=?",
      JSON.stringify({
        recording: { venue: "Kraken Community Iceplex", surface: "Rink 1" },
      }),
    );
    sql.exec(`INSERT OR REPLACE INTO hone_studies(team_id,source,due,home_color,away_color)
      VALUES('t','game-game',0,1,6)`);
    sql.exec(
      `INSERT INTO hone_path_films(team_id,film,job,parts) VALUES('t','game-game','game',?)`,
      JSON.stringify([[1, 1, first, last]]),
    );
    sql.exec(
      `INSERT INTO hone_paths(team_id,film,path,number,color,reads,sure,first,last)
        VALUES('t','game-game',1,85,1,31,94,?,?)`,
      first,
      last,
    );
    const [key] = plays(sql, player);
    expect(
      press(sql, player, key!, { verdict: "down", reason: "notMe" }),
    ).toMatchObject({ rating: { verdict: "down" } });
  });

  await dailyRun();
  expect(await cases()).toMatchObject([
    { reason: "notMe", state: "open", number: 85, people: 1 },
  ]);

  await db(
    (sql) =>
      void sql.exec(
        `INSERT INTO hone_number_fixes(team_id,film,path,first,moment,number,by,at)
          VALUES('t','game-game',1,?,?,71,'captain',?)`,
        first,
        moment,
        player.now,
      ),
  );
  nextDay();
  await dailyRun();
  expect(await cases()).toMatchObject([
    { reason: "notMe", state: "confirmed", number: 85, people: 1 },
  ]);

  await db((sql) => {
    const [key] = plays(sql, player);
    expect(press(sql, player, key!, { verdict: null })).toEqual({
      rating: null,
    });
  });
  nextDay();
  await dailyRun();
  expect(await cases()).toEqual([]);
  expect(await inStore((_, ratings) => ratings.counts())).toEqual([]);
});
