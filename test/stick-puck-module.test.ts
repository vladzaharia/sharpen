import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { runMigrations } from "../src/core/migrations";
import { recordVerified } from "../src/core/slots";
import { SEATTLE } from "../src/stick-puck/packs/index";
import { dueWeeks, publishAt, pullWeeks } from "../src/stick-puck/schedule";
import { STICK_PUCK_MIGRATIONS } from "../src/stick-puck/schema";
import {
  SP_HOURS,
  saveSpSettings,
  spChannel,
  spSettings,
} from "../src/stick-puck/settings";
import { zoneLabel, zoneName } from "../src/zones";
import { workshop } from "./helpers";

const LA = "America/Los_Angeles";
const inObject = <T>(run: (storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_instance, state) => {
    runMigrations(state.storage, STICK_PUCK_MIGRATIONS, "stick-puck");
    return run(state.storage);
  });
const at = (iso: string) => Date.parse(iso);
const defaults = {
  area: null,
  channelId: null,
  dropInChannelId: null,
  postDay: 7,
  postHour: 18,
  groups: [],
  follow: { all: false, regions: [], rinks: [] },
};

describe("schedule", () => {
  it("publishes the evening before the week, in the server zone", () => {
    expect(publishAt("2026-12-14", 7, 18, LA)).toBe(at("2026-12-14T02:00:00Z"));
    expect(publishAt("2027-03-15", 7, 18, LA)).toBe(at("2027-03-15T01:00:00Z"));
    expect(publishAt("2026-12-14", 1, 6, LA)).toBe(at("2026-12-14T14:00:00Z"));
    expect(publishAt("2026-12-14", 4, 18, LA)).toBe(at("2026-12-11T02:00:00Z"));
  });

  it("lists the weeks whose post time has come and that have not ended", () => {
    expect(dueWeeks(at("2026-12-14T03:00:00Z"), defaults, SEATTLE, LA)).toEqual(
      ["2026-12-07", "2026-12-14"],
    );
    expect(dueWeeks(at("2026-12-14T01:00:00Z"), defaults, SEATTLE, LA)).toEqual(
      ["2026-12-07"],
    );
  });

  it("pulls the next week from an hour before its post time", () => {
    expect(
      pullWeeks(at("2026-12-14T00:59:00Z"), defaults, SEATTLE, LA),
    ).toEqual(["2026-12-07"]);
    expect(
      pullWeeks(at("2026-12-14T01:00:00Z"), defaults, SEATTLE, LA),
    ).toEqual(["2026-12-07", "2026-12-14"]);
  });
});

describe("schedule around clock changes and the year's end", () => {
  const LONDON = "Europe/London";
  it("posts at the post time on both sides of a clock change", () => {
    expect(publishAt("2027-03-29", 7, 18, LONDON)).toBe(
      at("2027-03-28T17:00:00Z"),
    );
    expect(publishAt("2026-10-26", 7, 18, LONDON)).toBe(
      at("2026-10-25T18:00:00Z"),
    );
    expect(publishAt("2027-03-15", 7, 18, LA)).toBe(at("2027-03-15T01:00:00Z"));
    expect(publishAt("2026-11-02", 7, 18, LA)).toBe(at("2026-11-02T02:00:00Z"));
  });

  it("moves a post time the clock skips forward and takes the first of one it repeats", () => {
    // Nuuk's clock change fell at 22:00 on a Saturday.
    expect(publishAt("2013-04-01", 6, 22, "America/Godthab")).toBe(
      at("2013-03-31T01:00:00Z"),
    );
    expect(publishAt("2013-10-28", 6, 22, "America/Godthab")).toBe(
      at("2013-10-27T00:00:00Z"),
    );
  });

  it("posts the week of 28 December on the 27th and the week of 4 January on the 3rd", () => {
    expect(publishAt("2026-12-28", 7, 18, LA)).toBe(at("2026-12-28T02:00:00Z"));
    expect(publishAt("2027-01-04", 7, 18, LA)).toBe(at("2027-01-04T02:00:00Z"));
    expect(dueWeeks(at("2026-12-28T03:00:00Z"), defaults, SEATTLE, LA)).toEqual(
      ["2026-12-21", "2026-12-28"],
    );
    expect(dueWeeks(at("2027-01-04T03:00:00Z"), defaults, SEATTLE, LA)).toEqual(
      ["2026-12-28", "2027-01-04"],
    );
    expect(
      pullWeeks(at("2027-01-04T01:00:00Z"), defaults, SEATTLE, LA),
    ).toEqual(["2026-12-28", "2027-01-04"]);
    expect(
      pullWeeks(at("2027-01-04T00:59:00Z"), defaults, SEATTLE, LA),
    ).toEqual(["2026-12-28"]);
  });
});

describe("zone names", () => {
  it("says a zone as people do", () => {
    expect(zoneLabel("America/Los_Angeles")).toBe("Pacific time");
    expect(zoneLabel("America/New_York")).toBe("Eastern time");
    expect(zoneLabel("Europe/London")).toMatch(
      /^[A-Z][a-z]+( [A-Z][a-z]+)* time$/,
    );
    expect(zoneLabel("Europe/London")).not.toContain("/");
    expect(zoneName("America/Los_Angeles")).toBe("Pacific");
    expect(zoneName("America/New_York")).toBe("Eastern");
    expect(zoneName("Europe/London")).toBe("United Kingdom");
  });
});

describe("settings", () => {
  it("defaults to no area, no channel, Sunday at 6 PM", async () => {
    expect(await inObject((storage) => spSettings(storage.sql))).toEqual(
      defaults,
    );
  });

  it("stores each field and reads the channel through one accessor", async () => {
    const result = await inObject((storage) => {
      saveSpSettings(
        storage.sql,
        {
          area: "seattle",
          channelId: "100000000000000009",
          dropInChannelId: "100000000000000010",
          groups: ["drop-in:youth", "stick-puck:female", "stick-puck:female"],
          postDay: 6,
          postHour: 17,
        },
        "100000000000000004",
        5,
      );
      recordVerified(storage, ["100000000000000009"]);
      return {
        settings: spSettings(storage.sql),
        channel: spChannel({ storage }),
      };
    });
    expect(result).toEqual({
      settings: {
        area: "seattle",
        channelId: "100000000000000009",
        dropInChannelId: "100000000000000010",
        groups: ["stick-puck:female", "drop-in:youth"],
        follow: { all: true, regions: [], rinks: [] },
        postDay: 6,
        postHour: 17,
      },
      channel: "100000000000000009",
    });
  });

  it("refuses an hour outside 6 to 23, an unknown area, a day outside Thursday to Monday and a bad channel or group", async () => {
    expect(SP_HOURS[0]).toBe(6);
    expect(SP_HOURS.at(-1)).toBe(23);
    const refused = await inObject((storage) =>
      [
        { postHour: 5 },
        { postHour: 24 },
        { area: "nowhere" as never },
        { postDay: 2 },
        { channelId: "general" },
        { dropInChannelId: "general" },
        { groups: ["stick-puck:named" as never] },
        { groups: 5 as never },
        { groups: "named" as never },
      ].map((patch) => {
        try {
          saveSpSettings(storage.sql, patch, "1", 1);
          return null;
        } catch (error) {
          return (error as Error).name;
        }
      }),
    );
    expect(refused).toEqual(Array(9).fill("InputError"));
    expect(await inObject((storage) => spSettings(storage.sql))).toEqual(
      defaults,
    );
  });
});
