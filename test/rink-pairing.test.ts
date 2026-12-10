import { describe, expect, it } from "vitest";
import { daysmart } from "../src/stick-puck/adapters/daysmart";
import {
  baseTitle,
  DAYSMART_ROLES,
  pairRoles,
  REGISTRATION_ROLES,
  roleOf,
} from "../src/stick-puck/adapters/pairing";
import { rinkSource, SEATTLE } from "../src/stick-puck/packs/index";
import { SESSION_KINDS, type SessionKind } from "../src/stick-puck/types";
import baseline from "./fixtures/stick-puck/daysmart/parse-baseline.json";
import {
  krakenDoc,
  krakenDropInDoc,
  snokingDoc,
  snokingDropInDoc,
  snokingDropInWithLocker,
} from "./stick-puck-fixtures";

/** Skater title, goalie title, shared base title. */
const REGISTRATION_PAIRS: [string, string, string][] = [
  ["Public Hockey", "Public Hockey GOALIES", "public hockey"],
  ["40+ Hockey", "40+ Hockey GOALIES", "40+ hockey"],
  [
    "Women+Gender Diverse Hockey",
    "Women+Gender Diverse Hockey GOALIES",
    "women+gender diverse hockey",
  ],
  [
    "Drop-In Hockey: Adult Noon Hour",
    "Drop-In Hockey: Adult Noon Hour Goalie",
    "drop-in hockey: adult noon hour",
  ],
  [
    "Recreational Hockey 50yrs+",
    "Recreational Hockey 50yrs+ (GOALIE)",
    "recreational hockey 50yrs+",
  ],
  [
    "Skate - 40+ Hockey - Player",
    "Skate - 40+ Hockey - GOALIE",
    "skate - 40+ hockey",
  ],
  [
    "Noon Hockey 19yr+ Karen Magnussen Mon 11:45am-12:45pm PLAYER REGISTRATION",
    "Noon Hockey 19yr+ Karen Magnussen Mon 11:45am-12:45pm GOALIE REGISTRATION",
    "noon hockey 19yr+ karen magnussen mon 11:45am-12:45pm",
  ],
  [
    "Adult Hockey (Players Only)",
    "Adult Hockey (Goalies Only)",
    "adult hockey",
  ],
  [
    "30 + Drop In Hockey (Players Only)",
    "30 + Drop In Hockey (Goalies Only)",
    "30 + drop in hockey",
  ],
  [
    "Ice Hockey - Adult - Player",
    "Ice Hockey - Adult - Goalie",
    "ice hockey - adult",
  ],
  [
    "Drop In Ice Hockey (Player) - Adult",
    "Drop In Ice Hockey (Goalie) - Adult",
    "drop in ice hockey - adult",
  ],
  [
    "Drop In Ice Hockey for Women (Player) - Adult",
    "Drop In Ice Hockey for Women (Goalie) - Adult",
    "drop in ice hockey for women - adult",
  ],
  ["HOCKEY - ADULTS", "HOCKEY - GOALIE - ADULTS", "hockey - adults"],
  [
    "EVENING HOCKEY - ADULTS",
    "EVENING HOCKEY - ADULTS GOALIE",
    "evening hockey - adults",
  ],
];

describe("role words", () => {
  it.each(REGISTRATION_PAIRS)("pairs %s with %s", (skater, goalie, base) => {
    expect(roleOf(goalie, REGISTRATION_ROLES)).toBe("goalie");
    expect(roleOf(skater, REGISTRATION_ROLES)).not.toBe("goalie");
    expect(baseTitle(skater, REGISTRATION_ROLES)).toBe(base);
    expect(baseTitle(goalie, REGISTRATION_ROLES)).toBe(base);
  });

  it("names no role for a title without role words", () => {
    expect(roleOf("Public Hockey", REGISTRATION_ROLES)).toBeUndefined();
    expect(
      roleOf("Stick and Puck - Adult", REGISTRATION_ROLES),
    ).toBeUndefined();
    expect(roleOf("Public Hockey", DAYSMART_ROLES)).toBeUndefined();
  });

  it("reads the DaySmart role words the way the adapter always has", () => {
    expect(roleOf("Skater - Open Hockey", DAYSMART_ROLES)).toBe("skater");
    expect(roleOf("Open Hockey Goalie", DAYSMART_ROLES)).toBe("goalie");
    expect(roleOf("Open Hockey Goalies", DAYSMART_ROLES)).toBeUndefined();
    expect(roleOf("Goalie and Skater Hockey", DAYSMART_ROLES)).toBe("goalie");
    expect(baseTitle("Skater - Open  Hockey", DAYSMART_ROLES)).toBe(
      "open hockey",
    );
    expect(baseTitle("Open Hockey - GOALIE", DAYSMART_ROLES)).toBe(
      "open hockey -",
    );
  });
});

describe("pairRoles", () => {
  const entry = (
    pair: string,
    role: "skater" | "goalie" | undefined,
    item: string,
  ) => ({
    pair,
    role,
    item,
  });

  it("gives each skater entry the first goalie entry of its pair", () => {
    expect(
      pairRoles([
        entry("a", "goalie", "g1"),
        entry("a", "skater", "s1"),
        entry("a", "goalie", "g2"),
        entry("b", "skater", "s2"),
      ]),
    ).toEqual([{ skater: "s1", goalie: "g1" }, { skater: "s2" }]);
  });

  it("drops a goalie entry with no skater entry", () => {
    expect(pairRoles([entry("a", "goalie", "g1")])).toEqual([]);
  });

  it("keeps the order of the skater entries and counts an unnamed role as skater", () => {
    expect(
      pairRoles([
        entry("b", undefined, "s2"),
        entry("a", "skater", "s1"),
        entry("b", "goalie", "g2"),
      ]),
    ).toEqual([{ skater: "s2", goalie: "g2" }, { skater: "s1" }]);
  });
});

describe("DaySmart parse output", () => {
  const rinks = SEATTLE.rinks.filter((r) =>
    SESSION_KINDS.some((k) => rinkSource(r, k)?.adapter === "daysmart"),
  );
  const docs = {
    kraken: krakenDoc,
    snoking: snokingDoc,
    krakenDropIn: krakenDropInDoc,
    snokingDropIn: snokingDropInDoc,
    snokingDropInWithLocker,
  };
  const kinds: SessionKind[] = ["stick-puck", "drop-in"];
  const cases = Object.entries(docs).flatMap(([name, doc]) =>
    kinds.map((kind) => [`${name}|${kind}`, doc, kind] as const),
  );

  it("covers every captured case", () => {
    expect(cases.map(([key]) => key).sort()).toEqual(
      Object.keys(baseline).sort(),
    );
  });

  it.each(cases)("is unchanged for %s", (key, doc, kind) => {
    const sessions = daysmart.parse(rinks, JSON.stringify(doc()), SEATTLE, [
      kind,
    ]);
    expect(sessions).toEqual(baseline[key as keyof typeof baseline]);
  });
});
