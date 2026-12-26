/** Handing over: who hears, who may, and every way it ends. */

import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import {
  forgetOldHandovers,
  forgetPersonHandovers,
  told,
} from "../src/team/captain/handover-store";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { guildId, namespace, workshop } from "./helpers";
import { fogHawks } from "./scenes/03-captain-answers";
import { DAYS, hand, hid, rows } from "./scenes/03-captain-handover";
import { Bench, clock } from "./scenes/bench";
import { club, PEOPLE, type Person, TEAM } from "./scenes/club";

const seeded = async () => {
  const bench = new Bench();
  await bench.hold();
  await club("2026-12-21T18:20", fogHawks)(bench);
  return bench;
};

/** Which of the two a team message goes to. */
const hears = (b: Bench, when: string, about: Person[] = []) =>
  b.inServer((_, sql) => {
    const seat = (who: Person) =>
      sql
        .exec<{ personId: string; discordId: string }>(
          "SELECT person_id AS personId, discord_id AS discordId FROM profiles WHERE discord_id = ?",
          PEOPLE[who].id,
        )
        .one();
    const seats = [seat("Hollander"), seat("Dolo")];
    return told(
      sql,
      TEAM,
      seats,
      clock(when),
      about.map((who) => seat(who).personId),
    ).map((one) =>
      one.discordId === PEOPLE.Hollander.id ? "Hollander" : "Dolo",
    );
  });

const WHILE = "2026-12-23T12:00";
const toDolo = (b: Bench) =>
  new Set(b.out.filter((x) => x.reader === "Dolo").map((x) => x.id)).size;
/** Everything a person has been sent or shown so far. */
const read = (b: Bench, who: Person) =>
  JSON.stringify(b.out.filter((x) => x.reader === who).map((x) => x.message));
const last = (b: Bench, who: Person) =>
  JSON.stringify(b.out.filter((x) => x.reader === who).at(-1)?.message ?? "");

describe("handing over", () => {
  it("tells the other one for the days, the last day included, and both before and after", async () => {
    const b = await seeded();
    await hand(b);
    await b.alarm(4);
    expect(read(b, "Dolo")).toContain("the team is yours");
    expect(await hears(b, "2026-12-21T23:00")).toEqual(["Hollander", "Dolo"]);
    expect(await hears(b, WHILE)).toEqual(["Dolo"]);
    expect(await hears(b, "2026-12-28T23:59")).toEqual(["Dolo"]);
    expect(await hears(b, "2026-12-29T00:00")).toEqual(["Hollander", "Dolo"]);
    b.at("2026-12-28T18:00");
    await b.alarm(4);
    expect(read(b, "Hollander")).toContain("welcome back");
  });

  it("never leaves nobody to hear", async () => {
    const b = await seeded();
    await hand(b);
    // Dolo's own seat, own drop, a closed direct message.
    expect(await hears(b, WHILE, ["Dolo"])).toEqual(["Hollander", "Dolo"]);
    await b.inServer((_, sql) =>
      sql.exec(
        "INSERT OR REPLACE INTO dm_channels (user_id, channel_id, blocked_at, checked_at) VALUES (?, NULL, 1, 1)",
        PEOPLE.Dolo.id,
      ),
    );
    expect(await hears(b, WHILE)).toEqual(["Hollander", "Dolo"]);
  });

  it("tells both when they hand over to each other", async () => {
    const b = await seeded();
    await hand(b);
    await hand(b, DAYS, "Dolo");
    expect(await rows(b)).toHaveLength(2);
    expect(await hears(b, WHILE)).toEqual(["Hollander", "Dolo"]);
  });

  it("takes a no and a yes at once, and only from the one asked", async () => {
    const b = await seeded();
    await hand(b);
    await b.alarm(4);
    const [row] = await rows(b);
    const id = row?.id ?? "";
    await b.pressDirect(hid(id, "handover-cant"), "Moreau");
    await b.pressDirect(hid(id, "handover-cant"), "Hollander");
    expect(await hears(b, WHILE)).toEqual(["Dolo"]);
    await b.pressDirect(hid(id, "handover-cant"), "Dolo");
    expect(await hears(b, WHILE)).toEqual(["Hollander", "Dolo"]);
    await b.alarm(4);
    expect(read(b, "Hollander")).toContain("It is still yours");
    await b.pressDirect(hid(id, "handover-undo"), "Dolo");
    expect(await hears(b, WHILE)).toEqual(["Dolo"]);
  });

  it("rings the other one once for the same days, and three times a day at most", async () => {
    const b = await seeded();
    const again = async (back: string) => {
      const [row] = await rows(b);
      if (row) await b.pressDirect(hid(row.id, "handover-back"), "Hollander");
      await hand(b, { from: DAYS.from, back });
      await b.alarm(4);
    };
    await again(DAYS.back);
    const rung = toDolo(b);
    await again(DAYS.back);
    expect((await rows(b))[0]?.rang).toBe(1);
    expect(toDolo(b)).toBe(rung);
    for (const back of ["2026-12-29", "2026-12-30", "2026-12-31"])
      await again(back);
    expect((await rows(b))[0]?.rang).toBe(3);
  });

  it("refuses a day that has passed and more than sixty days", async () => {
    const b = await seeded();
    await b.pressDirect(hid(TEAM, "handover-typed"), "Hollander");
    await b.submit({ from: "2026-12-22", back: "2027-02-20" }, "Hollander");
    expect(last(b, "Hollander")).toContain("60 days at most");
    await b.pressDirect(hid(TEAM, "handover-typed"), "Hollander");
    await b.submit({ from: "2026-12-20", back: "2026-12-22" }, "Hollander");
    expect(last(b, "Hollander")).toContain("That day has passed");
    expect(await rows(b)).toHaveLength(0);
  });

  it("ends when a seat is taken away, also before the wake has run", async () => {
    const b = await seeded();
    await hand(b);
    const { roles } = PEOPLE.Dolo;
    PEOPLE.Dolo.roles = [];
    try {
      await b.pressDirect(hid(TEAM, "handover"), "Dolo");
      await b.alarm(4);
      expect((await rows(b))[0]?.ended).toBe("seat");
    } finally {
      PEOPLE.Dolo.roles = roles;
    }
  });

  it("still ends by itself after a restart", async () => {
    const b = await seeded();
    await hand(b);
    await b.alarm(4);
    await evictDurableObject(workshop());
    b.at("2026-12-28T18:00");
    await b.alarm(4);
    expect(read(b, "Hollander")).toContain("welcome back");
  });

  it("forgets a person both ways, and old rows after thirty days", async () => {
    const b = await seeded();
    await hand(b);
    const [row] = await rows(b);
    const again = await b.inServer((_, sql) =>
      forgetPersonHandovers(sql, row?.to_person ?? "", clock(WHILE)).map(
        (one) => one.from_person,
      ),
    );
    expect(again).toEqual([row?.from_person]);
    expect(await rows(b)).toHaveLength(0);
    await hand(b);
    await b.inServer((_, sql) =>
      forgetOldHandovers(sql, clock("2027-01-28T12:00")),
    );
    expect(await rows(b)).toHaveLength(0);
  });

  it("is installed on a server that stands at the step before", () =>
    runInDurableObject(
      namespace().getByName(`${guildId}-steps`),
      (_, { storage }) => {
        expect(TEAM_SCHEMA_MIGRATIONS.at(-1)?.name).toBe(
          "team-0098-captain-handover",
        );
        runMigrations(storage, CORE_MIGRATIONS, "core");
        runMigrations(storage, TEAM_SCHEMA_MIGRATIONS.slice(0, -1), "team");
        runMigrations(storage, TEAM_SCHEMA_MIGRATIONS, "team");
        expect(
          storage.sql.exec("SELECT COUNT(*) AS n FROM captain_handovers").one(),
        ).toEqual({ n: 0 });
      },
    ));
});
