import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addEvent,
  cancelEvent,
  editEvent,
  eventTeam,
  eventTimes,
  forgetTeamEvents,
  MAX_EVENTS_PER_DAY,
  MAX_UPCOMING_EVENTS,
  teamEvents,
} from "../src/team/events";
import { removeTeamGames } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const NOW = Date.UTC(2026, 11, 9, 12) / 1000;
const DAY = 86400;
const cap = { personId: "cap", mayManage: true };
const capOf = (teamId: string) => ({ ...cap, teamId });
const player = { personId: "p1", mayManage: false, teamId: "blue" };
const LA = "America/Los_Angeles";

const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => {
      state.storage.sql.exec("DELETE FROM team_events");
      return run(state.storage.sql);
    }),
  );
const fails = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
};
const input = (id: string, startsAt = NOW + DAY) => ({
  id,
  title: "Skate",
  startsAt,
  endsAt: startsAt + 3600,
});

describe("team events", () => {
  it("adds, edits and cancels with versions", () =>
    inServer((sql) => {
      const added = addEvent(
        sql,
        cap,
        "blue",
        { ...input("e1"), place: " Rink 2 " },
        NOW,
      );
      expect(added).toMatchObject({
        title: "Skate",
        place: "Rink 2",
        note: "",
        cancelled: false,
        version: 1,
      });
      const edited = editEvent(
        sql,
        capOf("blue"),
        "e1",
        { title: " Dinner ", note: "Bring cash" },
        1,
        NOW + 1,
      );
      expect(edited).toMatchObject({
        title: "Dinner",
        note: "Bring cash",
        place: "Rink 2",
        version: 2,
      });
      const cancelled = cancelEvent(sql, capOf("blue"), "e1", 2, NOW + 2);
      expect(cancelled).toMatchObject({ cancelled: true, version: 3 });
      expect(cancelEvent(sql, capOf("blue"), "e1", 2, NOW + 3).version).toBe(3);
      expect(
        fails(() =>
          editEvent(sql, capOf("blue"), "e1", { title: "x" }, 3, NOW),
        ),
      ).toBe("This event is cancelled.");
    }));

  it("holds a fixed number of upcoming events per team", () =>
    inServer((sql) => {
      for (let n = 0; n < MAX_UPCOMING_EVENTS; n++)
        addEvent(sql, cap, "blue", input(`e${n}`), NOW);
      expect(fails(() => addEvent(sql, cap, "blue", input("over"), NOW))).toBe(
        "Too many events coming up. Remove one first.",
      );
      // A repeated delivery of an earlier add still answers.
      expect(addEvent(sql, cap, "blue", input("e0"), NOW).id).toBe("e0");
      cancelEvent(sql, capOf("blue"), "e0", 1, NOW);
      expect(fails(() => addEvent(sql, cap, "blue", input("over"), NOW))).toBe(
        "",
      );
    }));

  it("holds a fixed number of events added in a day, cancelled ones included", () =>
    inServer((sql) => {
      for (let n = 0; n < MAX_EVENTS_PER_DAY; n++) {
        addEvent(sql, cap, "blue", input(`e${n}`), NOW);
        cancelEvent(sql, capOf("blue"), `e${n}`, 1, NOW);
      }
      expect(fails(() => addEvent(sql, cap, "blue", input("over"), NOW))).toBe(
        "Too many events added today. Try again tomorrow.",
      );
      expect(
        addEvent(sql, cap, "blue", input("over", NOW + 2 * DAY), NOW + DAY).id,
      ).toBe("over");
    }));

  it("refuses a stale version", () =>
    inServer((sql) => {
      addEvent(sql, cap, "blue", input("e1"), NOW);
      editEvent(sql, capOf("blue"), "e1", { title: "A" }, 1, NOW);
      expect(
        fails(() =>
          editEvent(sql, capOf("blue"), "e1", { title: "B" }, 1, NOW),
        ),
      ).toBe("This event changed.");
      expect(fails(() => cancelEvent(sql, capOf("blue"), "e1", 1, NOW))).toBe(
        "This event changed.",
      );
      expect(teamEvents(sql, ["blue"], 0, NOW * 2)[0]).toMatchObject({
        title: "A",
        cancelled: false,
      });
    }));

  it("a repeated add with the same id is one row", () =>
    inServer((sql) => {
      const first = addEvent(sql, cap, "blue", input("e1"), NOW);
      const again = addEvent(
        sql,
        cap,
        "blue",
        { ...input("e1"), title: "Other" },
        NOW + 5,
      );
      expect(again).toEqual(first);
      expect(sql.exec("SELECT COUNT(*) AS n FROM team_events").one().n).toBe(1);
    }));

  it("refuses an add that names another team's event id", () =>
    inServer((sql) => {
      const first = addEvent(sql, cap, "blue", input("e1"), NOW);
      expect(fails(() => addEvent(sql, cap, "red", input("e1"), NOW))).toBe(
        "Event not found.",
      );
      expect(addEvent(sql, cap, "blue", input("e1"), NOW)).toEqual(first);
    }));

  it("does not let a manager of one team change another team's event", () =>
    inServer((sql) => {
      addEvent(sql, cap, "blue", input("e1"), NOW);
      expect(eventTeam(sql, "e1")).toBe("blue");
      expect(eventTeam(sql, "nope")).toBeNull();
      expect(
        fails(() => editEvent(sql, capOf("red"), "e1", { title: "x" }, 1, NOW)),
      ).toBe("Event not found.");
      expect(fails(() => cancelEvent(sql, capOf("red"), "e1", 1, NOW))).toBe(
        "Event not found.",
      );
      expect(teamEvents(sql, ["blue"], 0, NOW * 2)[0]).toMatchObject({
        title: "Skate",
        cancelled: false,
        version: 1,
      });
    }));

  it("reads 200 teams in one call, by start", () =>
    inServer((sql) => {
      const ids = Array.from({ length: 200 }, (_, i) => `t${i}`);
      for (const [i, id] of ids.entries())
        addEvent(sql, cap, id, input(`e${i}`, NOW + (200 - i) * 60), NOW);
      const list = teamEvents(sql, ids, 0, NOW * 2);
      expect(list).toHaveLength(200);
      expect(list.map((e) => e.startsAt)).toEqual(
        [...list.map((e) => e.startsAt)].sort((a, b) => a - b),
      );
    }));

  it("refuses a player", () =>
    inServer((sql) => {
      expect(
        fails(() => addEvent(sql, player, "blue", input("e1"), NOW)),
      ).not.toBe("");
      addEvent(sql, cap, "blue", input("e1"), NOW);
      expect(
        fails(() => editEvent(sql, player, "e1", { title: "x" }, 1, NOW)),
      ).not.toBe("");
      expect(fails(() => cancelEvent(sql, player, "e1", 1, NOW))).not.toBe("");
      expect(teamEvents(sql, ["blue"], 0, NOW * 2)[0]).toMatchObject({
        title: "Skate",
        cancelled: false,
      });
    }));

  it("validates title, times, place and note", () =>
    inServer((sql) => {
      const add = (patch: object) =>
        fails(() =>
          addEvent(sql, cap, "blue", { ...input("v"), ...patch }, NOW),
        );
      expect(add({ title: "   " })).not.toBe("");
      expect(add({ title: "x".repeat(81) })).not.toBe("");
      expect(add({ title: "x".repeat(80) })).toBe("");
      sql.exec("DELETE FROM team_events");
      expect(add({ endsAt: NOW + DAY })).toBe(
        "The end must be after the start.",
      );
      expect(add({ startsAt: NOW + 800 * DAY, endsAt: NOW + 801 * DAY })).toBe(
        "Pick a date within two years.",
      );
      expect(add({ place: "p".repeat(81) })).not.toBe("");
      expect(add({ note: "n".repeat(301) })).not.toBe("");
      for (const field of ["title", "place", "note"])
        expect(add({ [field]: "Go kill yourself" })).toMatch(/threats/);
      expect(sql.exec("SELECT COUNT(*) AS n FROM team_events").one().n).toBe(0);
    }));

  it("reads a range across teams, cancelled included, by start", () =>
    inServer((sql) => {
      addEvent(sql, cap, "blue", input("b2", NOW + 3 * DAY), NOW);
      addEvent(sql, cap, "red", input("r1", NOW + 2 * DAY), NOW);
      addEvent(sql, cap, "blue", input("b1", NOW + DAY), NOW);
      addEvent(sql, cap, "green", input("g1", NOW + 2 * DAY), NOW);
      cancelEvent(sql, capOf("red"), "r1", 1, NOW);
      const list = teamEvents(sql, ["blue", "red"], NOW, NOW + 3 * DAY);
      expect(list.map((e) => [e.id, e.cancelled])).toEqual([
        ["b1", false],
        ["r1", true],
      ]);
      expect(teamEvents(sql, [], 0, NOW * 2)).toEqual([]);
      forgetTeamEvents(sql, "blue");
      expect(teamEvents(sql, ["blue", "red"], 0, NOW * 2)).toHaveLength(1);
    }));
});

describe("deleting a team", () => {
  it("removes its events and keeps other teams'", () =>
    inServer((sql) => {
      addEvent(sql, cap, "blue", input("b1"), NOW);
      addEvent(sql, cap, "red", input("r1"), NOW);
      removeTeamGames(sql, "blue");
      expect(teamEvents(sql, ["blue"], 0, NOW * 2)).toEqual([]);
      expect(teamEvents(sql, ["red"], 0, NOW * 2)).toHaveLength(1);
    }));
});

describe("eventTimes", () => {
  const at = (iso: string) => Date.parse(iso) / 1000;
  it("converts in the team's zone, either side of daylight time", () => {
    expect(
      eventTimes({ date: "2026-12-15", start: "19:00", end: "20:30" }, LA),
    ).toEqual({
      startsAt: at("2026-12-16T03:00:00Z"),
      endsAt: at("2026-12-16T04:30:00Z"),
    });
    expect(
      eventTimes({ date: "2026-07-15", start: "19:00", end: "20:00" }, LA)
        .startsAt,
    ).toBe(at("2026-07-16T02:00:00Z"));
  });
  it("refuses a time that does not exist (spring forward)", () => {
    expect(
      fails(() =>
        eventTimes({ date: "2026-03-08", start: "02:30", end: "03:30" }, LA),
      ),
    ).toContain("doesn't exist");
    expect(
      eventTimes({ date: "2026-03-08", start: "03:30", end: "04:30" }, LA)
        .startsAt,
    ).toBe(at("2026-03-08T10:30:00Z"));
  });
  it("refuses a time that happens twice (fall back)", () => {
    expect(
      fails(() =>
        eventTimes({ date: "2026-11-01", start: "01:30", end: "03:00" }, LA),
      ),
    ).toContain("happens twice");
    expect(
      fails(() =>
        eventTimes({ date: "2026-11-01", start: "09:00", end: "01:30" }, LA),
      ),
    ).toContain("happens twice");
    expect(
      eventTimes({ date: "2026-11-01", start: "00:30", end: "03:00" }, LA)
        .endsAt,
    ).toBe(at("2026-11-01T11:00:00Z"));
  });
});
