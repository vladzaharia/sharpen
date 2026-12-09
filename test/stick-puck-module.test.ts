import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { runMigrations } from "../src/core/migrations";
import { SEATTLE } from "../src/stick-puck/packs";
import { dueWeeks, publishAt, pullWeeks } from "../src/stick-puck/schedule";
import { STICK_PUCK_MIGRATIONS } from "../src/stick-puck/schema";
import {
  SP_HOURS,
  saveSpSettings,
  spChannel,
  spSettings,
} from "../src/stick-puck/settings";
import { workshop } from "./helpers";

const LA = "America/Los_Angeles";
const inObject = <T>(run: (storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_instance, state) => {
    runMigrations(state.storage, STICK_PUCK_MIGRATIONS, "stick-puck");
    return run(state.storage);
  });
const at = (iso: string) => Date.parse(iso);
const defaults = { area: null, channelId: null, postDay: 7, postHour: 18 };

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
          postDay: 6,
          postHour: 17,
        },
        "100000000000000004",
        5,
      );
      return {
        settings: spSettings(storage.sql),
        channel: spChannel({ storage }),
      };
    });
    expect(result).toEqual({
      settings: {
        area: "seattle",
        channelId: "100000000000000009",
        postDay: 6,
        postHour: 17,
      },
      channel: "100000000000000009",
    });
  });

  it("refuses an hour outside 6 to 23, an unknown area, a day outside Thursday to Monday and a bad channel", async () => {
    expect(SP_HOURS[0]).toBe(6);
    expect(SP_HOURS.at(-1)).toBe(23);
    const refused = await inObject((storage) =>
      [
        { postHour: 5 },
        { postHour: 24 },
        { area: "nowhere" as never },
        { postDay: 2 },
        { channelId: "general" },
      ].map((patch) => {
        try {
          saveSpSettings(storage.sql, patch, "1", 1);
          return null;
        } catch (error) {
          return (error as Error).name;
        }
      }),
    );
    expect(refused).toEqual(Array(5).fill("InputError"));
    expect(await inObject((storage) => spSettings(storage.sql))).toEqual(
      defaults,
    );
  });
});
