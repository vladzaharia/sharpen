import { afterEach, describe, expect, it, vi } from "vitest";
import { actionEmoji, linkEmoji, messageRows } from "../src/discord-layout";
import {
  answerEmoji,
  componentEmoji,
  lineEmoji,
  pairEmoji,
  positionEmoji,
  rankEmoji,
  resultEmoji,
  rollEmoji,
} from "../src/emojis";

const keys = Object.keys(
  import.meta.glob<string>("../assets/emojis/*.png", {
    eager: true,
    query: "?inline",
    import: "default",
  }),
).map((file) =>
  (/([^/]+)\.png$/.exec(file)?.[1] ?? "").replace(/^sharpen_/, ""),
);

async function withIds(emojis: Record<string, unknown>) {
  vi.resetModules();
  vi.doMock("../src/discord-emoji-ids.json", () => ({
    default: { applicationId: "1", emojis },
  }));
  return import("../src/emojis");
}
afterEach(() => {
  vi.doUnmock("../src/discord-emoji-ids.json");
  vi.resetModules();
});

describe("team emoji set", () => {
  it("ships the whole set", () => {
    expect(keys.length).toBe(262);
    for (const key of ["pos_c", "line_4", "number_00", "number_99", "number_9"])
      expect(keys).toContain(key);
  });

  it("falls back for every key without a registered id, never <:name:undefined>", async () => {
    const { textEmoji, componentEmoji: component } = await withIds({});
    for (const key of keys) {
      const text = textEmoji(key as never);
      expect(text, key).not.toContain("undefined");
      expect(text, key).not.toMatch(/^<a?:/);
      expect(component(key as never), key).toBeUndefined();
    }
  });

  it("writes plain words, or nothing, as the fallback: never a pictograph, never shared", async () => {
    const { textEmoji } = await withIds({});
    const seen = new Map<string, string>();
    for (const key of keys) {
      const text = textEmoji(key as never);
      expect(text, key).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(text, key).toMatch(/^[ -~×]*$/);
      if (!text || /^number_\d$/.test(key)) continue;
      expect(
        seen.get(text),
        `${key} shares "${text}" with ${seen.get(text)}`,
      ).toBeUndefined();
      seen.set(text, key);
    }
    expect(textEmoji("rank_a")).toBe("A");
    expect(textEmoji("pair_2")).toBe("");
    expect(textEmoji("jersey_dark")).toBe("");
  });

  it("writes words as their words when unregistered", async () => {
    const { textEmoji } = await withIds({});
    const expected = {
      result_win: "W",
      rank_c: "C",
      rank_a: "A",
      pen_minor: "Min",
      pen_double: "2×Min",
      pen_major: "Maj",
      pen_misconduct: "Mis",
      pen_game: "GM",
      pen_match: "Match",
      pen_bench: "Bench",
      pen_shot: "PS",
      pos_c: "",
      line_1: "",
      pair_1: "",
    } as const;
    for (const [key, text] of Object.entries(expected))
      expect(textEmoji(key as never), key).toBe(text);
    expect(textEmoji("number_07")).toBe("#7");
    expect(textEmoji("number_17")).toBe("#17");
    expect(textEmoji("number_00")).toBe("#00");
    expect(textEmoji("number_5")).toBe("5");
  });

  it("uses the registered emoji when it has an id", async () => {
    const { textEmoji, componentEmoji: component } = await withIds({
      pos_c: { id: "123", name: "pos_c", animated: false },
    });
    expect(textEmoji("pos_c")).toBe("<:pos_c:123>");
    expect(component("pos_c")).toEqual({
      id: "123",
      name: "pos_c",
      animated: false,
    });
  });

  it("names glyphs from their meaning", () => {
    expect(positionEmoji("C")).toBe("pos_c");
    expect(positionEmoji("w", true)).toBe("pos_w_alt");
    expect(positionEmoji("S")).toBe("pos_s");
    expect(positionEmoji("any")).toBe("pos_any");
    expect(lineEmoji(4)).toBe("line_4");
    expect(pairEmoji(2)).toBe("pair_2");
    expect(answerEmoji("maybe")).toBe("answer_maybe");
    expect(rollEmoji("noshow")).toBe("roll_noshow");
    expect(resultEmoji("otl")).toBe("result_otl");
    expect(rankEmoji("a")).toBe("rank_a");
  });
});

describe("team action emoji", () => {
  const game = (action: string) => actionEmoji(`tm:game:g1:${action}`);
  const dm = (action: string) => actionEmoji(`tm:dm:100:g1:${action}`);
  const table: Record<string, string[]> = {
    answer_in: ["in", "in-other", "still-in", "stay", "sub-accept"],
    pos_g: ["find-goalie"],
    answer_maybe: ["maybe"],
    answer_out: [
      "out",
      "next-out",
      "drop",
      "drop-confirm",
      "games",
      "out-other",
    ],
    answer_late: ["late"],
    note: ["note"],
    reminder: ["reminders"],
    game_manage: ["game"],
    people: ["answers"],
    game_day: ["gameday"],
    game: ["card"],
    positions: ["ranks"],
    lineup_rebuild: ["rebuild"],
    roster_spare: ["add-spare"],
    roster_sub: [
      "find-sub",
      "add-sub",
      "ask-selected",
      "ask-more",
      "add-walkin",
    ],
    mvp: ["mvp"],
    roll_here: ["confirm-roll", "here"],
    sync: ["sync"],
    link_linked: ["claim", "link"],
    link_unlinked: ["not-me", "unlink"],
    link_suggested: ["ask-access"],
    stats: ["stats", "season"],
    back: ["back"],
    activity: ["profile"],
    rules: ["rules", "appeals"],
    susp_active: ["add-susp"],
    elig_approved: ["approve"],
    appeal: ["appeal-sent"],
    reserved: ["reserve"],
  };
  it("gives each action one emoji and each emoji one meaning", () => {
    const actions = Object.values(table).flat();
    expect(new Set(actions).size).toBe(actions.length);
  });
  it("returns the glyph for each team action, in a server and in a DM", () => {
    for (const [emoji, actions] of Object.entries(table))
      for (const action of actions) {
        expect(game(action), `game ${action}`).toBe(emoji);
        expect(dm(action), `dm ${action}`).toBe(emoji);
        expect(actionEmoji(`tm:alert:a1:${action}`), `alert ${action}`).toBe(
          emoji,
        );
      }
  });
  it("reads the action of a DM id from its last segment", () => {
    expect(actionEmoji("tm:dm:100:a:b:claim")).toBe("link_linked");
    expect(actionEmoji("tm:dm:100:g1:in")).toBe("answer_in");
    expect(actionEmoji("tm:dm:100:in:b:settings")).toBeUndefined();
  });
  it("carries none for the actions listed without one", () => {
    for (const action of [
      "keep-off",
      "settings",
      "dismiss",
      "no-thanks",
      // Answering no to an ask, naming a duty or a place is not another state.
      "sub-decline",
      "cant-do-it",
      "ontime",
      "next",
      // The id "Next" answers to: no arrow anywhere.
      "my-games",
      "add-role",
      "note-submit",
    ]) {
      expect(game(action), action).toBeUndefined();
      expect(dm(action), action).toBeUndefined();
    }
    expect(actionEmoji("tm:offer:s1:no-thanks")).toBeUndefined();
  });
  it("picks the destination slot's glyph for apply", () => {
    expect(game("apply")).toBeUndefined();
    expect(actionEmoji("tm:game:g1:apply:g")).toBe("pos_g");
    expect(actionEmoji("tm:game:g1:apply:line-2")).toBe("line_2");
    expect(actionEmoji("tm:game:g1:apply:pair-3")).toBe("pair_3");
    expect(actionEmoji("tm:game:g1:apply:bench")).toBeUndefined();
    expect(actionEmoji("tm:alert:a1:apply:goalie.1a2b3c4d")).toBe("pos_g");
    expect(actionEmoji("tm:alert:a1:apply:pair-1.1a2b3c4d")).toBe("pair_1");
    expect(actionEmoji("tm:alert:a1:apply:g.1a2b3c4d")).toBe("pos_g");
  });
  it("reads nothing from a label", () => {
    const rows = messageRows([
      {
        type: 1,
        components: [
          { type: 2, style: 2, custom_id: "other:thing", label: "In" },
          { type: 2, style: 2, custom_id: "tm:game:g1:in", label: "Count me" },
        ],
      },
    ]);
    const [a, b] = rows[0]?.components ?? [];
    expect(a && "emoji" in a).toBe(false);
    expect(b && "emoji" in b).toBe(true);
  });
  it("maps link buttons by their destination, never by their label", () => {
    expect(linkEmoji("https://sharpen.here/dashboard?guild=1")).toBe(
      "dashboard",
    );
    expect(linkEmoji("https://sharpen.here/league/seasons/x")).toBe("league");
    expect(linkEmoji("https://sharpen.here/games/g1")).toBe("game");
    expect(linkEmoji("https://sharpen.here/apps/gameday/g1")).toBe("game_day");
    expect(linkEmoji("https://sharpen.here/rules")).toBe("rules");
    expect(linkEmoji("https://sharpen.here/")).toBe("sharpen");
    expect(linkEmoji("https://frontoffice.sharpen.here/?guild=1")).toBe(
      "dashboard",
    );
    expect(linkEmoji("https://frontoffice.sharpen.here/games/g1")).toBe("game");
    expect(linkEmoji("https://frontoffice.sharpen.here/teams")).toBe("team");
    expect(linkEmoji("https://frontoffice.sharpen.here/league")).toBe("league");
    expect(linkEmoji("https://rally.sharpen.here/?guild=1")).toBe("game_day");
    expect(
      linkEmoji(
        "https://rally.sharpen.here/0b1e4f0a-1c2d-4e3f-8a9b-0123456789ab",
      ),
    ).toBe("game_day");
    expect(linkEmoji("https://stride.sharpen.here/?guild=1")).toBe("sharpen");
    expect(linkEmoji("https://go.sharpen.here/?guild=1")).toBe("sharpen");
    expect(linkEmoji("https://discord.com/channels/1/2")).toBe("servers");
    expect(linkEmoji("https://discord.com/channels/1/2/3")).toBeUndefined();
    expect(linkEmoji("https://league.example/game/9")).toBeUndefined();
    const rows = messageRows([
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: "Open dashboard",
            url: "https://sharpen.here/dashboard",
            emoji: { name: "stale", id: "1" },
          },
          {
            type: 2,
            style: 5,
            label: "League profile",
            url: "https://sharpen.here/dashboard",
          },
        ],
      },
    ]);
    const [first, second] = rows[0]?.components ?? [];
    expect(first && "emoji" in first && first.emoji).toEqual(
      componentEmoji("dashboard"),
    );
    expect(second && "emoji" in second && second.emoji).toEqual(
      componentEmoji("dashboard"),
    );
  });
});
