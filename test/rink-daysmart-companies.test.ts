import { describe, expect, it } from "vitest";
import { daysmart } from "../src/stick-puck/adapters/daysmart";
import { SEATTLE } from "../src/stick-puck/packs/index";
import type { Pack, Rink, Session, SessionKind } from "../src/stick-puck/types";
import burnaby from "./fixtures/stick-puck/daysmart/canlan-burnaby.json";
import langley from "./fixtures/stick-puck/daysmart/canlan-langley.json";
import northShore from "./fixtures/stick-puck/daysmart/canlan-north-shore.json";
import delta from "./fixtures/stick-puck/daysmart/planetice-delta.json";
import mapleRidge from "./fixtures/stick-puck/daysmart/planetice-mapleridge-coquitlam.json";

const RANGE = { from: "2026-12-10", to: "2026-12-23" };
const CANLAN_TYPES = ["12", "13", "56"];

const rink = (
  id: string,
  company: string,
  facility: number,
  eventTypes: string[],
): Rink => {
  const source = {
    adapter: "daysmart",
    company,
    facility,
    eventTypes,
    roles: "plural",
  };
  return {
    id,
    name: id,
    url: "https://example.test/",
    source,
    dropIn: source,
  } as Rink;
};
const RINKS = [
  rink("canlan-scotia-barn", "canlan", 1, CANLAN_TYPES),
  rink("canlan-langley", "canlan", 2, CANLAN_TYPES),
  rink("canlan-north-shore", "canlan", 8, CANLAN_TYPES),
  rink("planet-ice-coquitlam", "planetice", 3, ["54", "57"]),
  rink("planet-ice-maple-ridge", "planetice", 4, ["54", "57"]),
  rink("planet-ice-delta", "planetice", 5, ["54", "57"]),
];
const PACK: Pack = {
  ...SEATTLE,
  timeZone: "America/Vancouver",
  rinks: RINKS,
  never: {
    "stick-puck": [/shinny|figure|holiday/i],
    "drop-in": [/stick\s*&\s*puck|figure|holiday|public skate/i],
  },
};
const of = (company: string) =>
  RINKS.filter((r) => (r.source as { company?: string }).company === company);
const parse = (
  company: string,
  docs: unknown[],
  kinds: SessionKind[],
): Session[] =>
  daysmart.parse(
    of(company),
    daysmart.merge?.(docs.map((d) => JSON.stringify(d))) ??
      JSON.stringify(docs[0]),
    PACK,
    kinds,
  );
const summary = (s: Session) => [
  s.rinkId,
  s.ref,
  s.surface,
  s.spots?.left,
  s.spots?.capacity,
  s.goalies?.left,
  s.goalies?.capacity,
];

describe("daysmart config", () => {
  const base = { adapter: "daysmart", company: "canlan" };
  it("accepts the new forms and rejects the rest", () => {
    for (const ok of [
      { ...base, facility: 8 },
      { ...base, eventTypes: ["56"] },
      { ...base, facility: 8, eventTypes: ["12", "13", "56"] },
      { ...base, eventTypeId: "13", facility: 1 },
      { ...base, eventTypeId: "13", facilityId: 1 },
      { ...base, roles: "plural" },
    ])
      expect(daysmart.isConfig(ok), JSON.stringify(ok)).toBe(true);
    for (const bad of [
      { ...base, eventTypeId: "13", eventTypes: ["13"] },
      { ...base, eventTypes: [] },
      { ...base, eventTypes: ["56", 12] },
      { ...base, eventTypes: ["56", ""] },
      { ...base, eventTypes: "56" },
      { ...base, facility: "8" },
      { ...base, facility: 8.5 },
      { ...base, facility: 8, facilityId: 8 },
      { ...base, roles: "singular" },
      { ...base, roles: true },
      { ...base, eventTypes: ["12,13"] },
      { ...base, eventTypes: ["1:2"] },
      { ...base, eventTypes: ["a"] },
      { ...base, facility: 0 },
      { ...base, facility: -1 },
      { ...base, facility: 1.5 },
    ])
      expect(daysmart.isConfig(bad), JSON.stringify(bad)).toBe(false);
  });
});

describe("daysmart request", () => {
  const plan = (kind: SessionKind, source: Rink["source"]) => {
    const r = {
      id: "x",
      name: "x",
      url: "https://example.test/",
      source,
      dropIn: source,
    } as Rink;
    return daysmart.plan([r], RANGE).filter((q) => q.kinds[0] === kind);
  };
  it("sends the facility and keys it", () => {
    const [request] = plan("stick-puck", {
      adapter: "daysmart",
      company: "canlan",
      eventTypeId: "56",
      facility: 8,
    });
    const params = new URL(request?.url ?? "").searchParams;
    expect(params.get("filter[resource.facility_id]")).toBe("8");
    expect(params.get("filter[event_type_id]")).toBe("56");
    expect(params.get("filter[event_type_id__in]")).toBeNull();
    expect(request?.key).toBe("daysmart:canlan:56::f8");
  });
  it("sends several event types as one filter", () => {
    const [request] = plan("drop-in", {
      adapter: "daysmart",
      company: "canlan",
      eventTypes: CANLAN_TYPES,
      facility: 2,
    });
    const params = new URL(request?.url ?? "").searchParams;
    expect(params.get("filter[event_type_id__in]")).toBe("12,13,56");
    expect(params.get("filter[event_type_id]")).toBeNull();
    expect(request?.key).toBe("daysmart:drop-in:canlan:12,13,56::f2");
  });
  it("keeps one request per facility", () => {
    const requests = daysmart.plan(of("canlan").slice(0, 2), RANGE);
    expect(requests.map((q) => q.key)).toEqual([
      "daysmart:canlan:12,13,56::f1",
      "daysmart:canlan:12,13,56::f2",
      "daysmart:drop-in:canlan:12,13,56::f1",
      "daysmart:drop-in:canlan:12,13,56::f2",
    ]);
  });
  it("sorts and de-duplicates event types in the key and the URL", () => {
    const requests = ["13", "12"].map((_, i) =>
      plan("stick-puck", {
        adapter: "daysmart",
        company: "canlan",
        eventTypes: i === 0 ? ["13", "12"] : ["12", "13", "12", "9"],
      }),
    );
    expect(requests[0]?.[0]?.key).toBe("daysmart:canlan:12,13:");
    expect(
      new URL(requests[0]?.[0]?.url ?? "").searchParams.get(
        "filter[event_type_id__in]",
      ),
    ).toBe("12,13");
    expect(requests[1]?.[0]?.key).toBe("daysmart:canlan:9,12,13:");
    const same = daysmart.plan(
      [{ eventTypes: ["12", "13"] }, { eventTypes: ["13", "12"] }].map(
        (extra, i) =>
          ({
            id: `r${i}`,
            name: "x",
            url: "https://example.test/",
            source: { adapter: "daysmart", company: "canlan", ...extra },
            dropIn: { adapter: "daysmart", company: "canlan", ...extra },
          }) as Rink,
      ),
      RANGE,
    );
    expect(same.filter((q) => q.kinds[0] === "stick-puck")).toHaveLength(1);
  });
  it("leaves one type and no facility exactly as before", () => {
    const [request] = plan("stick-puck", {
      adapter: "daysmart",
      company: "snoking",
      eventTypeId: "13",
    });
    expect(request?.key).toBe("daysmart:snoking:13:");
    expect(request?.url).toBe(
      "https://api.daysmartrecreation.com/v1/events?company=snoking&filter%5Bstart_date__gte%5D=2026-12-10&filter%5Bstart_date__lte%5D=2026-12-23&filter%5Bevent_type_id%5D=13&include=resource%2ChomeTeam%2Csummary&sort=start&page%5Bsize%5D=200&page%5Bnumber%5D=1",
    );
  });
  it("does not send the parse-only facility of a Seattle source", () => {
    const [request] = plan("stick-puck", {
      adapter: "daysmart",
      company: "snoking",
      eventTypeId: "13",
      facilityId: 1,
    });
    expect(request?.key).toBe("daysmart:snoking:13:");
    expect(request?.url).not.toContain("facility");
  });
});

describe("Canlan responses", () => {
  it("Burnaby: Stick and Puck on its own rinks, with spots", () => {
    const sessions = parse("canlan", [burnaby], ["stick-puck"]);
    expect(sessions.map(summary)).toEqual([
      ["canlan-scotia-barn", "5675690", "Rink 4", 20, 20, undefined, undefined],
      ["canlan-scotia-barn", "5676661", "Rink 4", 20, 20, undefined, undefined],
      ["canlan-scotia-barn", "5675692", "Rink 6", 20, 20, undefined, undefined],
    ]);
    expect(parse("canlan", [burnaby], ["drop-in"])).toEqual([]);
  });

  it("Langley: Shinny is the drop-in, with no goalie entry", () => {
    const stick = parse("canlan", [langley], ["stick-puck"]);
    expect(stick.map((s) => [s.rinkId, s.ref, s.surface])).toEqual([
      ["canlan-langley", "5936791", "Rink 2"],
      ["canlan-langley", "6024936", "Rink 1"],
    ]);
    const dropIn = parse("canlan", [langley], ["drop-in"]);
    expect(dropIn.map((s) => [s.rinkId, s.ref, s.surface])).toEqual([
      ["canlan-langley", "5936778", "Rink 2"],
      ["canlan-langley", "5936780", "Rink 1"],
    ]);
    expect(dropIn.every((s) => s.goalies === undefined)).toBe(true);
  });

  it("North Shore: Shinny Goalies pair with the Shinny entry", () => {
    const stick = parse("canlan", [northShore], ["stick-puck"]);
    expect(stick.map((s) => [s.ref, s.surface, s.spots])).toEqual([
      ["5942511", "Rink 1", { left: 16, capacity: 24 }],
      ["5942513", "Rink 2", { left: 24, capacity: 24 }],
      ["5942515", "Rink 3", { left: 24, capacity: 24 }],
      ["5942569", "Rink 2", { left: 24, capacity: 24 }],
    ]);
    const dropIn = parse("canlan", [northShore], ["drop-in"]);
    expect(dropIn).toHaveLength(1);
    expect(dropIn[0]).toMatchObject({
      rinkId: "canlan-north-shore",
      ref: "5942701",
      surface: "Rink 2",
      spots: { left: 7, capacity: 20 },
      goalies: { left: 1, capacity: 2 },
    });
  });

  it("several facilities in one response land on their own rinks", () => {
    const all = parse("canlan", [burnaby, langley, northShore], ["stick-puck"]);
    const byRink = new Map<string, number>();
    for (const s of all) byRink.set(s.rinkId, (byRink.get(s.rinkId) ?? 0) + 1);
    expect([...byRink]).toEqual([
      ["canlan-scotia-barn", 3],
      ["canlan-langley", 2],
      ["canlan-north-shore", 4],
    ]);
  });

  it("a rink keeps only its own facility when the response holds others", () => {
    const only = daysmart.parse(
      RINKS.filter((r) => r.id === "canlan-langley"),
      daysmart.merge?.(
        [burnaby, langley, northShore].map((d) => JSON.stringify(d)),
      ) ?? "",
      PACK,
      ["stick-puck"],
    );
    expect(only.map((s) => s.rinkId)).toEqual([
      "canlan-langley",
      "canlan-langley",
    ]);
  });

  it("a type outside the rink's list is dropped", () => {
    const doc = structuredClone(northShore);
    for (const e of doc.data) e.attributes.event_type_id = "37";
    expect(parse("canlan", [doc], ["stick-puck"])).toEqual([]);
  });
});

describe("Planet Ice responses", () => {
  it("Delta: every Stick and Puck lands on Delta with its sheet", () => {
    const sessions = parse("planetice", [delta], ["stick-puck"]);
    expect(sessions.map(summary)).toEqual([
      [
        "planet-ice-delta",
        "901822",
        "Legends Rink",
        20,
        20,
        undefined,
        undefined,
      ],
      [
        "planet-ice-delta",
        "901824",
        "American Rink",
        20,
        20,
        undefined,
        undefined,
      ],
      [
        "planet-ice-delta",
        "901826",
        "American Rink",
        17,
        20,
        undefined,
        undefined,
      ],
      [
        "planet-ice-delta",
        "901828",
        "American Rink",
        23,
        25,
        undefined,
        undefined,
      ],
      [
        "planet-ice-delta",
        "901830",
        "American Rink",
        17,
        20,
        undefined,
        undefined,
      ],
    ]);
    expect(parse("planetice", [delta], ["drop-in"])).toEqual([]);
  });

  it("Maple Ridge and Coquitlam share a response and are told apart by facility", () => {
    const sessions = parse("planetice", [mapleRidge], ["stick-puck"]);
    expect(sessions.map((s) => [s.rinkId, s.ref, s.surface])).toEqual([
      ["planet-ice-maple-ridge", "904570", "PIMR Rink 2"],
      ["planet-ice-coquitlam", "905932", "Rink #2"],
      ["planet-ice-coquitlam", "905938", "Rink #2"],
    ]);
  });

  it("all three facilities in one response", () => {
    const sessions = parse("planetice", [mapleRidge, delta], ["stick-puck"]);
    expect(new Set(sessions.map((s) => s.rinkId))).toEqual(
      new Set([
        "planet-ice-maple-ridge",
        "planet-ice-coquitlam",
        "planet-ice-delta",
      ]),
    );
    expect(sessions).toHaveLength(8);
  });
});
