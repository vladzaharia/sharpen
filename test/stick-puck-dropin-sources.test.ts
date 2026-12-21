import { describe, expect, it } from "vitest";
import { planPack } from "../src/stick-puck/adapters";
import { bond } from "../src/stick-puck/adapters/bond";
import { daysmart } from "../src/stick-puck/adapters/daysmart";
import { rectimes } from "../src/stick-puck/adapters/rectimes";
import { classify } from "../src/stick-puck/groups";
import { rinkKinds, rinkSource, SEATTLE } from "../src/stick-puck/packs/index";
import { zonedEpoch } from "../src/stick-puck/time";
import {
  type Session,
  type SessionKind,
  sessionKey,
} from "../src/stick-puck/types";
import {
  bondPage,
  bondWithDropIns,
  krakenDropInDoc,
  rectimesWithDropIns,
  snokingDropInDoc,
  snokingDropInWithLocker,
} from "./stick-puck-fixtures";

const BOTH: SessionKind[] = ["stick-puck", "drop-in"];
const DROP: SessionKind[] = ["drop-in"];
const rinksOf = (pred: (id: string) => boolean) =>
  SEATTLE.rinks.filter((r) => pred(r.id));
const kraken = rinksOf((id) => id === "kraken");
const snoking = rinksOf((id) => id.startsWith("snoking"));
const parseKraken = (doc: unknown) =>
  daysmart.parse(kraken, JSON.stringify(doc), SEATTLE, DROP);
const parseSnoking = (doc: unknown) =>
  daysmart.parse(snoking, JSON.stringify(doc), SEATTLE, DROP);
const by = (sessions: Session[], ref: string) =>
  sessions.find((s) => s.ref === ref);

describe("Kraken drop-ins", () => {
  it("pairs Kraken skater and goalie events and drops the locker room", () => {
    const sessions = parseKraken(krakenDropInDoc());
    expect(sessions).toHaveLength(3);
    expect(by(sessions, "398760")).toEqual({
      ref: "398760",
      kind: "drop-in",
      rinkId: "kraken",
      surface: "Rink 2",
      name: "Novice",
      spots: { left: 0, capacity: 20 },
      goalies: { left: 0, capacity: 2 },
      startsAt: zonedEpoch("2026-12-10", "12:30:00", SEATTLE.timeZone),
      endsAt: zonedEpoch("2026-12-10", "13:45:00", SEATTLE.timeZone),
    });
    const plain = by(sessions, "398835");
    expect(plain).toMatchObject({
      surface: "Rink 1",
      spots: { left: 0, capacity: 20 },
      goalies: { left: 0, capacity: 2 },
    });
    expect(plain).not.toHaveProperty("name");
    expect(plain).not.toHaveProperty("group");
    expect(by(sessions, "398812")).toMatchObject({
      surface: "Rink 1",
      startsAt: zonedEpoch("2026-12-18", "13:00:00", SEATTLE.timeZone),
    });
    for (const ref of ["398792", "398851", "407137"])
      expect(by(sessions, ref)).toBeUndefined();
  });

  it("an unpaired goalie is dropped; a skater alone has no goalies", () => {
    const doc = krakenDropInDoc();
    doc.data = doc.data.filter((e) => e.id !== "398851");
    const sessions = parseKraken(doc);
    expect(by(sessions, "398835")).toBeDefined();
    expect(by(sessions, "398835")).not.toHaveProperty("goalies");
    const goalieOnly = krakenDropInDoc();
    goalieOnly.data = goalieOnly.data.filter((e) => e.id !== "398835");
    expect(by(parseKraken(goalieOnly), "398851")).toBeUndefined();
    expect(by(parseKraken(goalieOnly), "398835")).toBeUndefined();
  });

  it("freestyle, Aspire and ice-dance Drop-in are not matched", () => {
    const doc = krakenDropInDoc();
    const base = doc.data.find((e) => e.id === "398835");
    if (!base) throw new Error("fixture");
    ["Skater - Aspire Freestyle | Drop-in", "Open Freestyle | Drop-in"].forEach(
      (name, i) => {
        const id = String(900 + i);
        doc.included.push({
          type: "teams",
          id,
          attributes: { name, facility_id: 1, team_type: "k" },
        });
        doc.data.push({
          ...structuredClone(base),
          id: `x${id}`,
          attributes: { ...base.attributes, hteam_id: Number(id) },
        });
      },
    );
    expect(parseKraken(doc)).toHaveLength(3);
  });

  it("needs a role in the team name and keeps only event type k", () => {
    const doc = krakenDropInDoc();
    const team = doc.included.find((i) => i.id === "14101");
    if (team?.attributes) team.attributes.name = "Drop-In";
    expect(by(parseKraken(doc), "398835")).toBeUndefined();
    const typed = krakenDropInDoc();
    const skater = typed.data.find((e) => e.id === "398835");
    if (skater) skater.attributes.event_type_id = "z";
    expect(by(parseKraken(typed), "398835")).toBeUndefined();
  });
});

describe("Sno-King drop-ins", () => {
  it("land on their arenas with names and groups", () => {
    const sessions = parseSnoking(snokingDropInDoc());
    expect(sessions).toHaveLength(5);
    expect(by(sessions, "475172")).toMatchObject({
      rinkId: "snoking-snoqualmie",
      group: "45-plus",
      name: "SOG 45+",
      goalies: { left: 1, capacity: 2 },
    });
    const chill = by(sessions, "475420");
    expect(chill).toMatchObject({
      rinkId: "snoking-renton",
      surface: "Small Ice",
      group: "named",
      name: "MH's chill",
      spots: { left: 3, capacity: 18 },
    });
    expect(chill).not.toHaveProperty("goalies");
    const lunch = by(sessions, "475278");
    expect(lunch).toMatchObject({
      rinkId: "snoking-kirkland",
      name: "Lunch hockey",
      spots: { left: 16, capacity: 18 },
    });
    expect(lunch).not.toHaveProperty("group");
    expect(lunch).not.toHaveProperty("goalies");
    expect(by(sessions, "475449")).toMatchObject({
      surface: "Large Ice",
      group: "named",
      name: "SKAHL beginner",
    });
    const weekend = by(sessions, "475494");
    expect(weekend).toMatchObject({
      spots: { left: 9, capacity: 20 },
      goalies: { left: 1, capacity: 2 },
    });
    expect(weekend).not.toHaveProperty("name");
    expect(weekend).not.toHaveProperty("group");
    expect(by(sessions, "526079")).toBeUndefined();
    expect(by(sessions, "498662")).toBeUndefined();
  });

  it("a locker child is never a skater or goalie", () => {
    const sessions = parseSnoking(snokingDropInWithLocker());
    expect(sessions).toHaveLength(5);
    expect(by(sessions, "527291")).toBeUndefined();
  });

  it("an unknown team or resource still throws", () => {
    const team = snokingDropInDoc();
    const event = team.data[0];
    if (event) event.attributes.hteam_id = 1;
    expect(() => parseSnoking(team)).toThrow();
    const resource = snokingDropInDoc();
    const first = resource.data[0];
    if (first) first.attributes.resource_id = 1234;
    expect(() => parseSnoking(resource)).toThrow();
  });
});

describe("RecTimes drop-ins", () => {
  const rinks = rinksOf((id) => id === "olympicview" || id === "lynnwood");
  const parse = (kinds: SessionKind[]) =>
    rectimes.parse(
      rinks,
      JSON.stringify(rectimesWithDropIns()),
      SEATTLE,
      kinds,
    );

  it("Adult Drop in and OVA Lunch Hockey are drop-ins, Friday Night Skates is not", () => {
    const sessions = parse(DROP);
    expect(sessions.map((s) => [s.rinkId, s.ref]).sort()).toEqual([
      ["lynnwood", "8084061"],
      ["lynnwood", "8084062"],
      ["olympicview", "8076695"],
      ["olympicview", "8076696"],
      ["olympicview", "8076697"],
    ]);
    for (const ref of ["8084061", "8084062"])
      expect(by(sessions, ref)).not.toHaveProperty("name");
    for (const ref of ["8076695", "8076696", "8076697"])
      expect(by(sessions, ref)).toMatchObject({
        name: "Lunch hockey",
        kind: "drop-in",
      });
  });

  it("a title that is both is one Stick and Puck session", () => {
    const bookings = rectimesWithDropIns();
    const base = bookings.find((x) => x.id === 8084061);
    if (!base) throw new Error("fixture");
    bookings.push({ ...base, id: 1, groupName: "Stick & Puck Drop in" });
    const sessions = rectimes.parse(
      rinks,
      JSON.stringify(bookings),
      SEATTLE,
      BOTH,
    );
    expect(sessions.filter((x) => x.ref === "1")).toMatchObject([
      { kind: "stick-puck" },
    ]);
  });

  it("both kinds from one response; Stick and Puck rows keep their kind", () => {
    const both = parse(BOTH);
    expect(both.filter((s) => s.kind === "stick-puck").length).toBeGreaterThan(
      0,
    );
    expect(both.filter((s) => s.kind === "drop-in")).toHaveLength(5);
    expect(parse(["stick-puck"]).every((s) => s.kind === "stick-puck")).toBe(
      true,
    );
  });
});

describe("Bond drop-ins", () => {
  const rinks = rinksOf((id) => id === "everett");
  const parse = (kinds: SessionKind[]) =>
    bond.parse(rinks, bondPage(bondWithDropIns()), SEATTLE, kinds);

  it("Drop In - Pay At Desk is a plain drop-in, Walk-On is not", () => {
    const sessions = parse(DROP);
    expect(sessions.map((s) => s.ref).sort()).toEqual(["6370843", "6370844"]);
    for (const s of sessions) {
      expect(s).toMatchObject({
        rinkId: "everett",
        kind: "drop-in",
        surface: "Community Rink",
        lockerRooms: "1 & 3",
      });
      expect(s).not.toHaveProperty("name");
      expect(s).not.toHaveProperty("group");
    }
  });

  it("strips leading emoji before classifying", () => {
    const slots = bondWithDropIns();
    const slot = slots.find((x) => x.id === 6370843);
    if (slot) slot.title = "🥅 Drop In - Pay At Desk";
    const found = bond
      .parse(rinks, bondPage(slots), SEATTLE, DROP)
      .find((x) => x.ref === "6370843");
    expect(found).toBeDefined();
    expect(found).not.toHaveProperty("name");
  });

  it("both kinds from one response", () => {
    const both = parse(BOTH);
    expect(both.some((s) => s.kind === "stick-puck")).toBe(true);
    expect(both.filter((s) => s.kind === "drop-in")).toHaveLength(2);
  });
});

describe("paged DaySmart documents", () => {
  const pages = () => {
    const doc = krakenDropInDoc();
    const goalie = doc.data.filter((e) => e.id === "398851");
    const first = {
      ...doc,
      data: doc.data.filter((e) => e.id !== "398851"),
    };
    const second = { ...doc, data: goalie };
    return { doc, first, second };
  };
  const merged = (...docs: unknown[]) =>
    daysmart.merge?.(docs.map((d) => JSON.stringify(d))) ?? "";

  it("a skater on one page and its goalie on the next pair after merge", () => {
    const { first, second } = pages();
    expect(by(parseKraken(first), "398835")).not.toHaveProperty("goalies");
    expect(parseKraken(second)).toEqual([]);
    expect(
      by(
        daysmart.parse(kraken, merged(first, second), SEATTLE, DROP),
        "398835",
      ),
    ).toMatchObject({ goalies: { left: 0, capacity: 2 } });
  });

  it("merging one page does not change what parse returns", () => {
    const { doc } = pages();
    expect(daysmart.parse(kraken, merged(doc), SEATTLE, DROP)).toEqual(
      parseKraken(doc),
    );
  });

  it("de-duplicates included by type and id", () => {
    const { first, second } = pages();
    const out = JSON.parse(merged(first, second));
    const keys = out.included.map(
      (i: { type: string; id: string }) => `${i.type}:${i.id}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("classify", () => {
  it("Stick and Puck keeps titles the old exclusions kept", () => {
    for (const title of ["Figure Stick & Puck", "LTS Stick & Puck"])
      expect(classify(SEATTLE, "stick-puck", title)).toEqual({});
  });

  type Flags = { inviteOnly?: boolean } | undefined;
  const cases: [SessionKind, string, Flags, unknown][] = [
    ["drop-in", "Drop-In", undefined, {}],
    ["drop-in", "Novice Drop-In", undefined, { name: "Novice" }],
    ["drop-in", "Adult Weekend Drop-In", undefined, {}],
    [
      "drop-in",
      "Adult (18+) Lunch Hockey",
      undefined,
      { name: "Lunch hockey" },
    ],
    [
      "drop-in",
      "SKAHL Beginner Drop-In",
      undefined,
      { group: "named", name: "SKAHL beginner" },
    ],
    ["drop-in", "DBHL", undefined, null],
    ["drop-in", "Goalie - DBHL Scrimmage", undefined, null],
    ["drop-in", "DBHL Skater", undefined, null],
    [
      "drop-in",
      "MH's Chill Drop-In",
      undefined,
      { group: "named", name: "MH's chill" },
    ],
    [
      "drop-in",
      "Rocco's Drop-In (Invite Only)",
      undefined,
      { group: "invite-only", name: "Rocco's" },
    ],
    [
      "drop-in",
      "Ritchie / Huscroft Drop-In (Invite Only)",
      undefined,
      { group: "invite-only", name: "Ritchie / Huscroft" },
    ],
    [
      "drop-in",
      "SOG 45+ (Invite Only) - Thu 3:30pm",
      undefined,
      { group: "45-plus", name: "SOG 45+" },
    ],
    [
      "drop-in",
      "SOG 60+ (Invite Only) - Mon 2:15pm",
      undefined,
      { group: "45-plus", name: "SOG 60+" },
    ],
    [
      "drop-in",
      "SOG 60+",
      { inviteOnly: true },
      { group: "45-plus", name: "SOG 60+" },
    ],
    [
      "drop-in",
      "Adult (18+) Drop-In",
      { inviteOnly: true },
      { group: "invite-only" },
    ],
    ["drop-in", "40+ Drop-In", undefined, { group: "45-plus", name: "40+" }],
    [
      "drop-in",
      "Adult Skills & Gameplay - Thu 9:45p",
      undefined,
      { group: "skills", name: "Skills & gameplay" },
    ],
    [
      "drop-in",
      "Women's Drop-In",
      undefined,
      { group: "female", name: "Women's" },
    ],
    ["drop-in", "Youth Drop-In", undefined, { group: "youth", name: "Youth" }],
    ["drop-in", "Drop-In", { inviteOnly: true }, { group: "invite-only" }],
    ["drop-in", "BEHL Sub Goalie Registration", undefined, null],
    ["drop-in", "Aspire Freestyle | Drop-in", undefined, null],
    ["drop-in", "Ice Dance & Testing | Ice Dance Drop-in", undefined, null],
    ["stick-puck", "Stick & Puck", undefined, {}],
    ["stick-puck", "Beginner Stick & Puck", undefined, {}],
    ["stick-puck", "Youth Stick & Puck", undefined, { group: "youth-family" }],
    ["stick-puck", "SJHA STICK & PUCK", undefined, { group: "youth-family" }],
    [
      "stick-puck",
      "Stick & Puck 10 & Under",
      undefined,
      { group: "youth-family" },
    ],
    ["stick-puck", "Girls Stick and Puck", undefined, { group: "female" }],
  ];
  it.each(cases)("%s %j %j", (kind, title, flags, expected) =>
    expect(classify(SEATTLE, kind, title, flags)).toEqual(expected),
  );

  it.each([
    "🥅 YOUTH Stick & Puck (13 & Under, Parents Welcome)",
    "LTP Family Stick & Puck (14 and under)",
    "Stick & Puck (Female only)",
    "SJHA STICK & PUCK",
    "Families Stick & Puck",
    "Women Stick & Puck",
    "Women's Stick & Puck",
    "Womens Stick & Puck",
    "Women’s Stick & Puck",
    "Girls Stick & Puck",
    "Ladies Stick & Puck",
    "Kids Stick & Puck",
    "U14 Stick & Puck",
    "Stick & Puck 12U",
    "Stick & Puck Under 12",
    "stick & puck under14",
  ])("Stick and Puck groups %s", (title) =>
    expect(classify(SEATTLE, "stick-puck", title)?.group).toBeDefined(),
  );
  it.each([
    "Stick & Puck",
    "Beginner Stick & Puck",
    "🥅 Stick & Puck (LR 1 & 3) (HALF-ICE 6am-7am)",
    "December 9 - Stick N Puck",
    "Kraken Day Stick & Puck",
    "KCI Anniversary Stick & Puck",
    "Stick & Puck (LR 1 & 3) (HALF-ICE 6am-7am)",
    "Stick & Puck- (LR 2 & 4)",
  ])("Stick and Puck keeps %s plain", (title) =>
    expect(classify(SEATTLE, "stick-puck", title)).toEqual({}),
  );

  it("caps a name at 40 characters on a word boundary", () => {
    const name = classify(
      SEATTLE,
      "drop-in",
      "Alpha Bravo Charlie Delta Echo Foxtrot Golf Hotel India",
    )?.name;
    expect(name).toBe("Alpha bravo charlie delta echo foxtrot");
  });
});

describe("planning", () => {
  const range = { from: "2026-12-01", to: "2026-12-15" };
  it("plans each request with the supported kinds", () => {
    const requests = planPack(SEATTLE, range);
    const sno = ["snoking-kirkland", "snoking-renton", "snoking-snoqualmie"];
    expect(requests.map((r) => [r.key, r.kinds, r.rinkIds])).toEqual([
      ["daysmart:kraken::%Stick%Puck%", ["stick-puck"], ["kraken"]],
      ["daysmart:snoking:13:", ["stick-puck"], sno],
      ["daysmart:drop-in:kraken::%Drop%", ["drop-in"], ["kraken"]],
      ["daysmart:drop-in:snoking:9:", ["drop-in"], sno],
      ["rectimes:ova", BOTH, ["olympicview", "lynnwood"]],
      ["bond:everett-community-ice-rink", BOTH, ["everett"]],
      ["woocommerce:kent-valley", ["stick-puck"], ["kent-valley"]],
    ]);
    const params = (key: string) =>
      new URL(requests.find((r) => r.key === key)?.url ?? "").searchParams;
    const krakenDrop = params("daysmart:drop-in:kraken::%Drop%");
    expect(krakenDrop.get("filter[homeTeam.name__like]")).toBe("%Drop%");
    expect(krakenDrop.has("filter[event_type_id]")).toBe(false);
    expect(
      params("daysmart:drop-in:snoking:9:").get("filter[event_type_id]"),
    ).toBe("9");
    const body = requests.find((r) => r.key === "rectimes:ova")?.body;
    expect(JSON.parse(body ?? "{}").venueIds).toEqual([1145, 1146]);
  });
});

describe("keys", () => {
  it("keeps Stick and Puck keys and adds the drop-in name", () => {
    expect(sessionKey({ rinkId: "a", startsAt: 5, kind: "stick-puck" })).toBe(
      "a:5:",
    );
    expect(sessionKey({ rinkId: "a", startsAt: 5, kind: "drop-in" })).toBe(
      "a:5::drop-in:",
    );
    const novice = sessionKey({
      rinkId: "a",
      startsAt: 5,
      kind: "drop-in",
      name: "Novice",
    });
    const dbhl = sessionKey({
      rinkId: "a",
      startsAt: 5,
      kind: "drop-in",
      name: "DBHL",
    });
    expect(novice).not.toBe(dbhl);
    expect(novice.split(":")[1]).toBe("5");
  });

  it("every key from the fixtures fits a Discord option value", () => {
    const sessions = [
      ...parseKraken(krakenDropInDoc()),
      ...parseSnoking(snokingDropInDoc()),
      ...rectimes.parse(
        SEATTLE.rinks.filter((r) => r.dropIn?.adapter === "rectimes"),
        JSON.stringify(rectimesWithDropIns()),
        SEATTLE,
        BOTH,
      ),
      ...bond.parse(
        rinksOf((id) => id === "everett"),
        bondPage(bondWithDropIns()),
        SEATTLE,
        BOTH,
      ),
    ];
    expect(sessions.length).toBeGreaterThan(10);
    expect(new Set(sessions.map(sessionKey)).size).toBe(sessions.length);
    for (const s of sessions)
      expect(sessionKey(s).length).toBeLessThanOrEqual(100);
  });
});

describe("Seattle pack", () => {
  it("only Kent Valley lists Stick and Puck alone", () => {
    for (const rink of SEATTLE.rinks) {
      expect(rinkKinds(rink)).toEqual(
        rink.id === "kent-valley" ? ["stick-puck"] : BOTH,
      );
      expect(rinkSource(rink, "drop-in")).toBe(rink.dropIn);
      expect(rinkSource(rink, "stick-puck")).toBe(rink.source);
    }
  });

  it("links to Sno-King drop-ins with event_type=9", () => {
    for (const rink of SEATTLE.rinks.filter((r) => r.id.startsWith("snoking")))
      expect(rink.dropInUrl?.endsWith("event_type=9")).toBe(true);
  });
});
