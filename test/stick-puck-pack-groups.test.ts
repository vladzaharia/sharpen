import { runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { SETTING_INVALID } from "../src/copy";
import { SECTIONS } from "../src/core/sections";
import { classify } from "../src/stick-puck/groups";
import { stickPuckModule } from "../src/stick-puck/module";
import { groupWords, PACKS, SEATTLE } from "../src/stick-puck/packs/index";
import { groupOn, spSettings } from "../src/stick-puck/settings";
import type { Pack, PackId } from "../src/stick-puck/types";
import { admin, channelId, guildId, workshop } from "./helpers";
import { swapModule } from "./team-stub";

const OTHER = "100000000000000777";

/** A second area, for tests only: its own groups, its own rules, its own never-posted titles. */
const HARBOR: Pack<PackId> = {
  id: "harbor" as PackId,
  name: "Harbor",
  timeZone: "America/Vancouver",
  dailyBudget: 50,
  rinks: SEATTLE.rinks.slice(0, 1),
  groups: [
    { kind: "stick-puck", group: "women", name: "Women" },
    { kind: "drop-in", group: "masters", name: "Masters" },
  ],
  rules: [
    { kind: "stick-puck", group: "women", test: (t) => /women/i.test(t) },
    { kind: "drop-in", group: "masters", test: (t) => /masters/i.test(t) },
  ],
  never: { "stick-puck": [], "drop-in": [/\bcamp\b/i] },
};

const areaChoices = SECTIONS.find((s) => s.id === "ice-times")?.fields.find(
  (f) => f.id === "area",
)?.choices as string[];
let restore = () => {};
beforeAll(() => {
  restore = swapModule(stickPuckModule);
  (PACKS as Record<string, Pack>).harbor = HARBOR;
  areaChoices.push("harbor");
});
afterAll(() => {
  restore();
  delete (PACKS as Record<string, Pack>).harbor;
  areaChoices.splice(areaChoices.indexOf("harbor"), 1);
});
beforeEach(async () => {
  vi.setSystemTime(new Date("2026-12-10T20:00:00Z"));
  await workshop().bootstrap(guildId);
});

const save = async (values: Record<string, unknown>) => {
  const outcome = await workshop().submitSettings(
    admin,
    guildId,
    {
      action: "settings-section",
      requestId: crypto.randomUUID(),
      section: "ice-times",
      values,
    },
    [channelId, OTHER],
  );
  return "error" in outcome ? outcome.error : "";
};
const stored = () =>
  runInDurableObject(workshop(), (_i, state) => spSettings(state.storage.sql));
const own = async () => {
  const answer = await workshop().settingsRead(admin, guildId);
  const section = "own" in answer ? answer.own["ice-times"] : undefined;
  return {
    values: section,
    choices: ((section?.groupChoices ?? []) as { value: string }[]).map(
      (c) => c.value,
    ),
    receives: (section?.receives ?? []) as string[],
  };
};

describe("groups follow the area", () => {
  it("classifies with the pack's own rules and never-posted titles", () => {
    expect(classify(SEATTLE, "drop-in", "45+ Hockey")?.group).toBe("45-plus");
    expect(classify(HARBOR, "drop-in", "45+ Hockey")?.group).not.toBe(
      "45-plus",
    );
    expect(classify(HARBOR, "drop-in", "Masters hockey")?.group).toBe(
      "masters",
    );
    expect(classify(SEATTLE, "drop-in", "Masters hockey")?.group).not.toBe(
      "masters",
    );
    expect(classify(HARBOR, "stick-puck", "Women's stick")?.group).toBe(
      "women",
    );
    expect(classify(HARBOR, "drop-in", "Camp week")).toBeNull();
    expect(classify(SEATTLE, "drop-in", "Camp week")).not.toBeNull();
    expect(classify(SEATTLE, "drop-in", "DBHL Division 3")).toBeNull();
  });

  it("names a group from its pack", () => {
    expect(groupWords(HARBOR, "drop-in", "masters")).toBe("Masters");
    expect(groupWords(SEATTLE, "drop-in", "masters")).toBeUndefined();
    expect(groupWords(SEATTLE, "drop-in", "45-plus")).toBe("45 and over");
  });

  it("filters sessions by the stored switch of the chosen area", () => {
    const s = { groups: ["drop-in:masters"] } as never;
    expect(groupOn(s, "drop-in", "masters")).toBe(true);
    expect(groupOn(s, "drop-in", "45-plus")).toBe(false);
    expect(groupOn(s, "drop-in", undefined)).toBe(true);
  });

  it("offers no groups without an area, then the chosen area's own", async () => {
    expect((await own()).choices).toEqual([]);
    await save({ area: "seattle", channelId });
    const seattle = (await own()).choices;
    expect(seattle).toContain("drop-in:45-plus");
    expect(seattle).not.toContain("drop-in:masters");
    await save({ area: "harbor" });
    expect((await own()).choices).toEqual([
      "stick-puck:women",
      "drop-in:masters",
    ]);
  });

  it("validates groups against the area, also when both arrive together", async () => {
    expect(await save({ groups: ["drop-in:masters"] })).toBe(SETTING_INVALID);
    expect(await save({ area: "harbor", groups: ["drop-in:45-plus"] })).toBe(
      SETTING_INVALID,
    );
    expect(await save({ area: "harbor", groups: ["drop-in:masters"] })).toBe(
      "",
    );
    expect((await stored()).groups).toEqual(["drop-in:masters"]);
    expect(await save({ groups: ["drop-in:45-plus"] })).toBe(SETTING_INVALID);
  });

  it("clears the chosen groups when the area changes", async () => {
    await save({ area: "seattle", groups: ["drop-in:45-plus"] });
    expect((await stored()).groups).toEqual(["drop-in:45-plus"]);
    await save({ area: "harbor" });
    expect(await stored()).toMatchObject({ area: "harbor", groups: [] });
    await save({ area: "harbor", groups: ["stick-puck:women"] });
    await save({ area: "harbor", postHour: 9 });
    expect((await stored()).groups).toEqual(["stick-puck:women"]);
    await save({ area: "seattle" });
    expect((await stored()).groups).toEqual([]);
  });

  it("says what the chosen area's group receives, in its words", async () => {
    await save({
      area: "harbor",
      channelId,
      dropInChannelId: OTHER,
      groups: ["drop-in:masters"],
    });
    expect((await own()).receives.join("\n")).toContain("Masters");
  });
});
