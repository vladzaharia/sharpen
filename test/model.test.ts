import { describe, expect, it } from "vitest";
import { commands } from "../src/commands";
import { COMPONENTS_V2 } from "../src/discord-layout";
import { textEmoji } from "../src/emojis";
import { HOLLOW_CATALOG, INITIAL_HOLLOWS } from "../src/hollows";
import { parseLocalTime, parseSession, renderSession } from "../src/model";
import { retiredCommands } from "../src/registration";
import { creation } from "./helpers";

describe("Pacific times and Discord contracts", () => {
  it("removes the roster, hollows, images, and booking actions from cancelled session messages", () => {
    const config = {
      ...parseSession(creation(3), Date.now() / 1000),
      cancelled: true,
    };
    const message = renderSession(
      config,
      [{ slot: 0, user_id: "100000000000000004", hollow_id: "fire-3_8" }],
      Date.now() / 1000,
    );
    const content = JSON.stringify(message);
    expect(content).toContain("Session cancelled");
    expect(content).toContain("\\n\\n**Session cancelled**");
    expect(content).toContain(config.description);
    expect(content).not.toContain("Available");
    expect(content).not.toContain("100000000000000004");
    expect(content).not.toContain("Reserve slot");
    expect(content).not.toContain("Cancel reservation");
    expect(content).not.toContain("FIRE");
    expect(content).not.toContain("thumbnail");
  });
  it("writes each hollow size in words beside its emojis", () => {
    const config = parseSession(creation(2), Date.now() / 1000);
    const content = JSON.stringify(
      renderSession(
        config,
        [
          { slot: 0, user_id: "100000000000000004", hollow_id: "fire-3_8" },
          {
            slot: 1,
            user_id: "100000000000000005",
            hollow_id: "fire-3_8",
            actual_hollow_id: "radius-1_2",
            completed_at: 1,
          },
        ],
        Date.now() / 1000,
      ),
    );
    expect(content).toContain("3/8″ FIRE");
    expect(content).toContain("Sharpened · ");
    expect(content).toContain("changed from 3/8″ FIRE");
    expect(content).toContain("**Full** · 2 slots");
  });
  it("interprets winter and summer times using Pacific daylight-saving rules", () => {
    expect(parseLocalTime("2030-01-08 18:00")).toBe(
      Date.parse("2030-01-09T02:00:00Z") / 1000,
    );
    expect(parseLocalTime("2030-07-08 18:00")).toBe(
      Date.parse("2030-07-09T01:00:00Z") / 1000,
    );
    expect(() => parseLocalTime("2030-03-10 02:30")).toThrow();
    expect(() => parseLocalTime("2030-11-03 01:30")).toThrow();
    expect(() => parseLocalTime("2030-02-30 18:00")).toThrow();
  });
  it("has every verified finishing hollow and the four owned rings", () => {
    expect(HOLLOW_CATALOG).toHaveLength(21);
    expect(HOLLOW_CATALOG.filter((h) => h.kind === "FIRE")).toHaveLength(4);
    expect(
      INITIAL_HOLLOWS.map(
        (id) => HOLLOW_CATALOG.find((h) => h.id === id)?.label,
      ),
    ).toEqual(['3/8" FIRE', '1/2"', '1/2" FIRE', '5/8"']);
  });
  it("validates priority settings together and bounds session capacity", () => {
    const now = Date.now() / 1000;
    expect(() => parseSession(creation(21), now)).toThrow();
    expect(() =>
      parseSession(
        creation(3, [
          { name: "priority_role", type: 8, value: "100000000000000099" },
        ]),
        now,
      ),
    ).toThrow(/together/);
  });
  it("keeps the largest roster in a rich Discord card without truncating slots", () => {
    const config = parseSession(creation(20), Date.now() / 1000);
    const message = renderSession(
      config,
      Array.from({ length: 20 }, (_, slot) => ({
        slot,
        user_id: "100000000000000004",
        hollow_id: "radius-1-3_4",
      })),
      Date.now() / 1000,
    );
    expect(message.flags).toBe(COMPONENTS_V2);
    expect(message.embeds).toBeUndefined();
    const container = message.components?.[0];
    if (container?.type !== 17) throw new Error("Expected rich container");
    const text = container.components.find((c) => c.type === 10);
    expect(text?.content.length).toBeLessThanOrEqual(4000);
    expect(text?.content).toContain("20. <t:");
    expect(
      text?.content.split(
        `${textEmoji("radius_ring")} ${textEmoji("hollow_1_3_4")}`,
      ).length,
    ).toBe(21);
    const actions = container.components.find((c) => c.type === 1);
    expect(actions?.components[0]).toMatchObject({ disabled: true });
    expect(commands.map((c) => c.name)).toEqual([
      "profile",
      "sharpen",
      "team",
      "rules",
    ]);
    // A command with no handler is deleted from Discord, never left registered.
    for (const name of [
      "register",
      "teams",
      "sharpen-panel",
      "hollow-request",
      "hollows",
      "sharpen-stats",
      "sharpen-profile",
      "sharpen-setup",
      "sharpen-settings",
    ]) {
      expect(retiredCommands, name).toContain(name);
      expect(
        commands.map((c) => c.name),
        name,
      ).not.toContain(name);
    }
  });
});
