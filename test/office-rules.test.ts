import { describe, expect, it } from "vitest";
import type { RulebookSettings } from "../src/team/rules/books/settings";
import type { RuleView } from "../src/team/rules/store";
import {
  changedRules,
  firstChange,
  fromTheHit,
  kept,
  markedParts,
  replacedBy,
  ruleFaults,
  slotOf,
  unsavedRule,
  wordsOf,
} from "../web/apps/office/rule-words";
import {
  choices,
  namesOf,
  settles,
  teamLine,
  usedLine,
} from "../web/apps/office/rulebook-choice";

const book = (id: string, parent?: string) =>
  ({
    id,
    name: id,
    parent,
    edition: "",
    enabled: true,
  }) as unknown as RulebookSettings["books"][number];
const books = [
  book("usah"),
  book("hockey-canada"),
  book("bc-hockey", "hockey-canada"),
  book("khl", "usah"),
];

describe("the books a team plays by", () => {
  it("says them in the order they decide", () => {
    expect(namesOf(books, ["usah", "khl"])).toEqual(["khl", "usah"]);
    expect(namesOf(books, [])).toEqual([]);
  });

  it("says whether a team follows the server or has its own", () => {
    const team = { id: "t", selected: ["usah"], inherited: true };
    expect(teamLine(books, team as never)).toBe(
      "Plays by: usah · As the server",
    );
    expect(teamLine(books, { ...team, inherited: false } as never)).toBe(
      "Plays by: usah · Its own",
    );
    expect(teamLine(books, { ...team, id: "" } as never)).toBe(
      "Plays by: usah",
    );
    const own = { ...team, inherited: false, selected: [] };
    expect(teamLine(books, own as never)).toBe("No rulebook · Its own");
    expect(teamLine(books, { ...own, inherited: true } as never)).toBe(
      "No rulebook · As the server",
    );
    expect(teamLine(books, { ...own, id: "" } as never)).toBe("No rulebook");
  });

  it("names the teams that keep a book on", () => {
    const teams = [
      { name: "Blue", selected: ["khl"] },
      { name: "Red", selected: ["khl", "usah"] },
      { name: "Gold", selected: [] },
    ] as never;
    const khl = { id: "khl", edition: "2026" } as never;
    expect(usedLine(khl, teams)).toBe("2026 · Used by Blue, Red");
    expect(usedLine({ id: "bc", edition: "2025" } as never, teams)).toBe(
      "2025",
    );
  });

  it("offers each book that is on, alone and before the ones it builds on", () => {
    expect(choices(books)).toEqual([
      ["usah"],
      ["hockey-canada"],
      ["bc-hockey"],
      ["bc-hockey", "hockey-canada"],
      ["khl"],
      ["khl", "usah"],
    ]);
  });
  it("leaves out a book that is off", () => {
    const some = books.map((one) =>
      one.id === "usah" || one.id === "bc-hockey"
        ? { ...one, enabled: false }
        : one,
    );
    expect(choices(some)).toEqual([["hockey-canada"], ["khl"]]);
  });
  it("counts taking the club's books as a change even when the books agree", () => {
    const own = { selected: ["usah"] as const, inherited: false };
    expect(settles(own, ["usah"], false)).toBe(false);
    expect(settles(own, ["usah"], true)).toBe(true);
    expect(settles(own, [], false)).toBe(true);
  });
});

const rule = (more: Partial<RuleView>) =>
  ({
    key: "a",
    title: "Fighting",
    body: "Out for the game. Out for the next one.",
    citation: "III.C",
    page: 4,
    league_decides: 0,
    ...more,
  }) as RuleView;

describe("the words of a rule", () => {
  it("names every field that cannot be saved", () => {
    expect(ruleFaults(wordsOf(rule({})))).toEqual({});
    expect(
      Object.keys(
        ruleFaults({
          title: " ",
          body: "x".repeat(301),
          citation: "",
          page: "0",
          decides: false,
        }),
      ),
    ).toEqual(["title", "body", "citation", "page"]);
    expect(ruleFaults(wordsOf(rule({ body: "x".repeat(300) })))).toEqual({});
  });
  it("lists what differs from the version in use", () => {
    const now = [rule({}), rule({ key: "b", page: 5 }), rule({ key: "c" })];
    const was = [rule({}), rule({ key: "b" })];
    expect(changedRules(now, was).map((one) => one.rule.key)).toEqual([
      "b",
      "c",
    ]);
  });
  it("shows the sentence that changed", () => {
    expect(
      firstChange("Out for the game. Pay a fine.", "Out for the game. Sit."),
    ).toEqual({ gone: "Pay a fine.", come: "Sit." });
    expect(firstChange("Same", "Same")).toEqual({});
  });
  it("marks a typed word at the start of a word only", () => {
    expect(markedParts("Fighting, a fight", ["fight"])).toEqual([
      { text: "Fighting", hit: true },
      { text: ", a ", hit: false },
      { text: "fight", hit: true },
    ]);
    expect(markedParts("infighting", ["fight"])).toEqual([
      { text: "infighting", hit: false },
    ]);
  });
  it("starts a long text where the typed word is", () => {
    expect(fromTheHit("One. Two pucks. Three.", ["puck"])).toBe(
      "Two pucks. Three.",
    );
    expect(fromTheHit("One. Two.", ["puck"])).toBe("One. Two.");
  });
});

describe("publishing a draft", () => {
  const rule = (set: string, key: string) =>
    ({ rule_set_id: set, key }) as RuleView;

  it("finds the rule whose typed words are not in the draft", () => {
    const rules = [rule("draft", "a"), rule("draft", "b")];
    kept.set(slotOf(rule("other", "a")), {} as never);
    expect(unsavedRule(rules, "draft")).toBeUndefined();
    kept.set(slotOf(rule("draft", "b")), {} as never);
    expect(unsavedRule(rules, "draft")).toBe(rules[1]);
    kept.clear();
  });

  it("compares a draft with its own league only", () => {
    const set = (id: string, provider: string, state = "published") => ({
      id,
      provider,
      league_ref: null,
      state,
    });
    const sets = [set("x", "one"), set("new", "two"), set("old", "two")];
    expect(replacedBy(set("d", "two", "draft"), sets)?.id).toBe("new");
    expect(replacedBy(set("d", "three", "draft"), sets)).toBeUndefined();
  });
});
