import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { ADAPTERS, packHosts, planPack } from "../src/stick-puck/adapters";
import { type ArenaWeek, horizonOf } from "../src/stick-puck/arena-week";
import type { RinkFeed } from "../src/stick-puck/feed";
import { type Classified, classify } from "../src/stick-puck/groups";
import {
  defaultFollow,
  followedRinks,
  rinkKinds,
  rinkSource,
  VANCOUVER,
} from "../src/stick-puck/packs/index";
import { arenaMessage, dayBlocks } from "../src/stick-puck/render";
import { zonedEpoch } from "../src/stick-puck/time";
import { SESSION_KINDS, type SessionKind } from "../src/stick-puck/types";
import activenetBurnaby from "./fixtures/stick-puck/activenet/burnaby.json";
import activenetPoco from "./fixtures/stick-puck/activenet/cityofportcoquitlam.json";
import activenetHandshake from "./fixtures/stick-puck/activenet/handshake.html?raw";
import parkBoardActivities from "./fixtures/stick-puck/activenet/park-board-activities.json";
import parkBoardMeetings from "./fixtures/stick-puck/activenet/park-board-meetings.json";
import activenetVancouver from "./fixtures/stick-puck/activenet/vancouver.json";
import activenetWestVan from "./fixtures/stick-puck/activenet/westvanrec.json";
import dsBurnaby from "./fixtures/stick-puck/daysmart/canlan-burnaby.json";
import dsLangley from "./fixtures/stick-puck/daysmart/canlan-langley.json";
import dsNorthShore from "./fixtures/stick-puck/daysmart/canlan-north-shore.json";
import dsDelta from "./fixtures/stick-puck/daysmart/planetice-delta.json";
import dsMapleRidge from "./fixtures/stick-puck/daysmart/planetice-mapleridge-coquitlam.json";
import pmCoquitlamHockey from "./fixtures/stick-puck/perfectmind/cityofcoquitlam-drop-in-hockey.json";
import pmCoquitlamPuck from "./fixtures/stick-puck/perfectmind/cityofcoquitlam-stick-ring-puck.json";
import pmDelta from "./fixtures/stick-puck/perfectmind/cityofdelta.json";
import pmNewWestHockey from "./fixtures/stick-puck/perfectmind/cityofnewwestminster-ice-hockey.json";
import pmNewWestPuck from "./fixtures/stick-puck/perfectmind/cityofnewwestminster-stick-and-puck.json";
import pmNewWestRing from "./fixtures/stick-puck/perfectmind/cityofnewwestminster-stick-puck-ring.json";
import pmPortMoody from "./fixtures/stick-puck/perfectmind/cityofportmoody.json";
import pmSurrey from "./fixtures/stick-puck/perfectmind/cityofsurrey.json";
import pmHandshake from "./fixtures/stick-puck/perfectmind/handshake-page.html?raw";
import pmNvrcHockey from "./fixtures/stick-puck/perfectmind/nvrc-hockey-rec-adult.json";
import pmNvrcPuck from "./fixtures/stick-puck/perfectmind/nvrc-stick-and-puck.json";
import pmRichmond from "./fixtures/stick-puck/perfectmind/richmondcity.json";
import showpass from "./fixtures/stick-puck/showpass/showpass.json";
import ubc from "./fixtures/stick-puck/ubc/ubc.json";
import golden from "./fixtures/stick-puck/vancouver-plan.json";
import { outbound } from "./setup";

const KIND_LABEL: Record<SessionKind, string> = {
  "stick-puck": "Stick and Puck",
  "drop-in": "Drop in",
};

describe("the Vancouver pack", () => {
  it("is Vancouver in Vancouver time with the scale limits", () => {
    expect(VANCOUVER.id).toBe("vancouver");
    expect(VANCOUVER.name).toBe("Vancouver");
    expect(VANCOUVER.timeZone).toBe("America/Vancouver");
    expect(VANCOUVER.dailyBudget).toBe(480);
    expect(VANCOUVER.hostDaily).toEqual({
      default: 40,
      hosts: {
        "anc.ca.apm.activecommunities.com": 170,
        "api.daysmartrecreation.com": 140,
      },
    });
    expect(VANCOUVER.refreshMs).toEqual({
      spots: 21_600_000,
      plain: 21_600_000,
    });
  });

  it("has nine regions, each with a rink, and one region per rink", () => {
    const regions = (VANCOUVER.regions ?? []).map((r) => r.id);
    expect(regions).toEqual([
      "vancouver",
      "north-shore",
      "burnaby-new-west",
      "tri-cities",
      "ridge-meadows",
      "richmond",
      "delta",
      "surrey-white-rock",
      "langley",
    ]);
    for (const region of regions)
      expect(
        VANCOUVER.rinks.filter((r) => r.region === region).length,
      ).toBeGreaterThan(0);
    for (const rink of VANCOUVER.rinks)
      expect(regions.filter((id) => id === rink.region)).toHaveLength(1);
  });

  it("lists 39 rinks with unique ids, https links and a source or a drop-in", () => {
    expect(VANCOUVER.rinks).toHaveLength(39);
    const ids = VANCOUVER.rinks.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rink of VANCOUVER.rinks) {
      expect(rink.id).toMatch(/^[a-z0-9-]{1,40}$/);
      expect(new URL(rink.url).protocol).toBe("https:");
      expect(rinkKinds(rink).length).toBeGreaterThan(0);
      for (const kind of SESSION_KINDS) {
        const config = rinkSource(rink, kind);
        if (config)
          expect(ADAPTERS[config.adapter].isConfig(config)).toBe(true);
      }
    }
  });

  it("links each Park Board rink to its own page", () => {
    const link = (id: string) => VANCOUVER.rinks.find((r) => r.id === id)?.url;
    const pages: Record<string, string> = {
      "britannia-arena": "britannia-rink",
      "hillcrest-arena": "hillcrest-rink",
      "killarney-arena": "killarney-rink",
      "kitsilano-arena": "kitsilano-rink",
      "kerrisdale-arena": "kerrisdale-cyclone-taylor-arena",
      "sunset-arena": "sunset-rink",
      "trout-lake-arena": "trout-lake-rink",
      "west-end-arena": "west-end-rink",
    };
    for (const [id, page] of Object.entries(pages))
      expect(link(id)).toBe(
        `https://vancouver.ca/parks-recreation-culture/${page}.aspx`,
      );
  });

  it("names the groups in order", () => {
    expect(
      VANCOUVER.groups.map((g) => `${g.kind}:${g.group}:${g.name}`),
    ).toEqual([
      "stick-puck:family:Family",
      "drop-in:family:Family",
      "stick-puck:youth:Kids and youth",
      "drop-in:youth:Kids and youth",
      "stick-puck:women:Women and gender diverse",
      "drop-in:women:Women and gender diverse",
      "stick-puck:toonie:Toonie",
      "drop-in:toonie:Toonie",
      "drop-in:30-40:30+ and 40+ hockey",
      "drop-in:seniors:Seniors hockey (50+)",
      "drop-in:para:Para and sledge hockey",
      "drop-in:skills:Skills and learn to play",
      "drop-in:fun:Adult fun hockey",
    ]);
  });

  it("reads each kind of every rink from the system the notes verified", () => {
    const adapters = (kind: SessionKind) =>
      Object.fromEntries(
        VANCOUVER.rinks.map((r) => [
          r.id,
          rinkSource(r, kind)?.adapter ?? null,
        ]),
      );
    expect(adapters("stick-puck")).toMatchObject({
      "britannia-arena": "activenet",
      "ubc-thunderbird": "ubc",
      "harry-jerome-arena": "perfectmind",
      "canlan-north-shore": "daysmart",
      "planet-ice-delta": "daysmart",
      "langley-events-centre": "showpass",
      "north-delta-rec-centre": null,
    });
    expect(adapters("drop-in")).toMatchObject({
      "killarney-arena": "activenet",
      "kerrisdale-arena": "activenet",
      "harry-jerome-arena": null,
      "moody-park-arena": null,
      "planet-ice-coquitlam": null,
      "north-delta-rec-centre": "perfectmind",
      "langley-events-centre": "showpass",
    });
  });
});

/** Rinks and kinds whose labels come from the notes: no stored sample holds them. */
const NOTES_ONLY: string[] = [
  "port-coquitlam-cc:stick-puck:Arena 2 (Green)",
  "port-coquitlam-cc:drop-in:Arena 2 (Green)",
  "george-preston-rec-centre:stick-puck:George Preston Recreation Centre",
];
const STICK_PUCK: [string, Classified | null][] = [
  ["Stick, Puck & Ring", {}],
  ["Adult Stick, Puck & Ring", {}],
  ["Stick and Puck: 5-8y", { group: "youth" }],
  ["Stick and Puck: 9-11y", { group: "youth" }],
  ["Stick and Puck: 12y+", { group: "youth" }],
  ["Stick and Puck: 18y+", {}],
  ["Shoot and Score 18yrs+", {}],
  ["Shoot & Score 18yrs+", {}],
  ["Shoot and Score 8-17yrs", { group: "youth" }],
  ["Skate - Ring, Stick and Puck", {}],
  ["Stick & Puck - Adult", {}],
  ["Stick, Ring & Puck", {}],
  ["Adult Stick, Ring & Puck", {}],
  ["Family Stick, Ring & Puck", { group: "family" }],
  ["Female Stick, Ring & Puck", { group: "women" }],
  ["Toonie Stick, Ring & Puck", { group: "toonie" }],
  ["Adult Ring, Stick & Puck", {}],
  ["Youth Ring, Stick & Puck", { group: "youth" }],
  ["Family Ring, Stick & Puck", { group: "family" }],
  ["STICK AND PUCK - ADULTS", {}],
  [
    "STICK AND PUCK - ADULT AND CHILD (12 YEARS AND UNDER)",
    { group: "family" },
  ],
  ["Drop In Stick and Puck - 13+", {}],
  ["Drop In Stick and Puck - Children", { group: "youth" }],
  ["Drop In Stick and Puck - Parent Participation", { group: "family" }],
  ["Drop In Stick and Puck for Women - 13+", { group: "women" }],
  ["Stick and Puck", {}],
  ["Stick and Puck - Youth", { group: "youth" }],
  ["Stick and Puck - Children", { group: "youth" }],
  ["Stick & Puck", {}],
  ["Adult Stick & Puck", {}],
  ["Family Stick & Puck", { group: "family" }],
  ["Stick & Puck (Under 12)", { group: "youth" }],
  ["Stick & Puck (Over 13)", {}],
  ["Stick & Puck (all ages)", {}],
  ["Teen Stick & Puck (13-17)", { group: "youth" }],
  ["All Ages Stick and Puck - Arena 2", {}],
  ["Parent and Tot (Ages 0-5) Stick and Puck", { group: "family" }],
  ["Youth (Ages 13-18) Stick and Puck", { group: "youth" }],
  ["Children and Youth (Ages 6-18) Stick and Puck", { group: "youth" }],
  ["Stick and Puck Family Hillcrest Fri 10:00-11:15am", { group: "family" }],
  ["Public Skate", null],
  ["Public Skate - Toonie", null],
  ["Family Play and Skate", null],
  ["Playtime on Ice", null],
  ["Tot and Parent Hockey", null],
  ["Hockey Basics", null],
  ["Figure Skating Open", null],
  ["Competitive Dance", null],
  ["Holiday Skate", null],
  ["Shinny", null],
  ["Sportball: Floor Hockey", null],
  ["Recreational Ringette 18yrs+", null],
  ["Figure Skating Star 3", null],
  ["Power Skating", null],
  ["Adult 19yr+ Figure Skating", null],
  ["Ball Hockey", null],
  ["Floor Hockey", null],
  ["Toonie Skate", null],
  ["Adult Skate", null],
  ["Everyone Welcome Skate", null],
  ["Winter Wonderland", null],
  ["Santa Skate", null],
  ["Family Skate", null],
  ["Learn to Skate", null],
  ["LR 3", null],
  ["Dressing Room 2", null],
  ["Sub-goalie sign-up", null],
  // DaySmart type 56 holds both kinds: a title is Stick and Puck only when it says so.
  ["Pond Hockey 10-17yrs Canlan", null],
  ["Adult Drop-In Hockey", null],
  ["Adult Drop-In Hockey Goalies", null],
  ["Shinny Goalies", null],
  ["Figure Skating Open", null],
  ["Birthday Party", null],
];

/** A plain drop-in posts by default; `label` is the name it keeps when the title says which plain drop-in it is. */
const plain = (label?: string): Classified => (label ? { name: label } : {});
const group = (g: string, name: string): Classified => ({ group: g, name });
const NEVER = null;

/** Every drop-in title of the notes' sections 4.1 and 4.2 (and the few of 4.3 to 4.5 that decide), as the adapter hands it over: the role words of a pair are already gone, the rink, day and time are not. */
const DROP_IN: [string, Classified | null][] = [
  // Vancouver Park Board (ActiveNet): "<Rink> Arena - <Name> - <Day> <time>"
  ["Hillcrest Arena - Public Hockey - Monday 7:30pm", plain()],
  ["Britannia Arena - Public Hockey -Thursday 12:30pm", plain()],
  ["Sunset Arena - 40+ Hockey - Monday 10:00am", group("30-40", "40+ hockey")],
  [
    "Trout Lake Arena - 40+ Hockey - Wednesday 11:45am",
    group("30-40", "40+ hockey"),
  ],
  ["|Adult Fun Hockey|", group("fun", "Adult fun hockey")],
  [
    "Britannia Arena - Women+Gender Diverse Hockey - Friday 12:00pm",
    group("women", "Women + gender diverse hockey"),
  ],
  [
    "Britannia Arena - Women + Gender Diverse Learn to Play Hockey - Friday 1:00pm",
    group("women", "Women + gender diverse learn to play"),
  ],
  [
    "Hillcrest Arena - Para Hockey Beg - Sunday 9:00am",
    group("para", "Para hockey beg"),
  ],
  ["|Family Fun Hockey|", group("family", "Family fun hockey")],
  [
    "Skating - Adult Learn to Play Hockey",
    group("skills", "Adult learn to play hockey"),
  ],
  ["Skating - Power Skating", NEVER],
  // West Vancouver (ActiveNet)
  ["Drop-In Hockey: Adult Noon Hour", plain("Adult noon hour")],
  ["Drop-In Hockey: Adult Drop-In Hockey", plain()],
  [
    "Hockey Lessons: Adult Hockey Skills and Drills Drop-in (Fri)",
    group("skills", "Adult hockey skills and drills"),
  ],
  ["Hockey Lessons: Adult Hockey Skills and Drills (Tue)", NEVER],
  ["Hockey Lessons: Hockey for Fun", NEVER],
  ["Sportball: Floor Hockey", NEVER],
  // Burnaby (ActiveNet)
  ["Reserve In Advance: Recreational Hockey", plain()],
  ["Reserve In Advance: Recreational Hockey 18yrs+", plain()],
  [
    "Reserve In Advance: Recreational Hockey 50yrs+",
    group("seniors", "Recreational hockey 50yrs+"),
  ],
  ["Reserve In Advance: Recreational Ringette 18yrs+", NEVER],
  ["Reserve In Advance: Figure Skating", NEVER],
  ["Reserve In Advance: Shoot and Score 18yrs+", NEVER],
  // Port Coquitlam (ActiveNet)
  ["Skate - 40+ Hockey - Player", group("30-40", "40+ hockey")],
  // NVRC (PerfectMind)
  [
    "Noon Hockey 19yr+ Karen Magnussen Friday 11:45am-12:45pm",
    plain("Noon hockey"),
  ],
  ["Pond Hockey 10-17yrs Canlan", group("youth", "Pond hockey 10-17yrs")],
  [
    "Family Pond Hockey 6-12yrs Canlan Thursday 5:45-6:35pm",
    group("family", "Family pond hockey 6-12yrs"),
  ],
  // Coquitlam (PerfectMind)
  ["Adult Hockey", plain()],
  ["Adult Drop-in Hockey", plain()],
  ["30 + Drop In Hockey", group("30-40", "30+ hockey")],
  ["Toonie Adult Hockey", group("toonie", "Toonie adult hockey")],
  // New Westminster (PerfectMind)
  ["Ice Hockey - Adult", plain()],
  // Port Moody (PerfectMind)
  ["Drop-in Adult Hockey (full hockey equipment required)", plain()],
  // Richmond (PerfectMind)
  ["REGISTERED VISIT - HOCKEY - ADULTS", plain()],
  ["REGISTERED VISIT - EVENING HOCKEY - ADULTS", plain("Evening hockey")],
  ["Early Morning Adult Hockey", plain("Early morning adult hockey")],
  [
    "REGISTERED VISIT - EARLY MORNING ADULT HOCKEY",
    plain("Early morning adult hockey"),
  ],
  ["REGISTERED VISIT - WEEKEND HOCKEY - ADULTS", plain("Weekend hockey")],
  ["REGISTERED VISIT - HOCKEY - 55+", group("seniors", "Hockey 55+")],
  ["REGISTERED VISIT - HOCKEY - 65+", group("seniors", "Hockey 65+")],
  ["REGISTERED VISIT - HOCKEY - 70+", group("seniors", "Hockey 70+")],
  ["REGISTERED VISIT - FIGURE SKATE - ALL AGES", NEVER],
  // Delta (PerfectMind)
  ["Adult Drop In Hockey", plain()],
  ["Adult Drop In Hockey 55+", group("seniors", "Adult hockey 55+")],
  ["Adult Skate", NEVER],
  // Surrey (PerfectMind)
  ["Drop In Ice Hockey - Adult", plain()],
  ["Drop In Ice Hockey - 40+", group("30-40", "Ice hockey 40+")],
  ["Drop In Ice Hockey - 60+", group("seniors", "Ice hockey 60+")],
  ["Drop In Ice Hockey - Youth", group("youth", "Youth ice hockey")],
  [
    "Drop In Ice Hockey for Women - Adult",
    group("women", "Ice hockey for women"),
  ],
  // DaySmart: Canlan
  ["Shinny", plain("Shinny")],
  ["Sledge Shinny", group("para", "Sledge shinny")],
  ["Stick & Puck", NEVER],
  ["Adult Stick & Puck", NEVER],
  ["Shinny Goalies", plain("Shinny")],
  ["Birthday Party", NEVER],
  ["Figure Skating Open", NEVER],
  ["Public Skating", NEVER],
  ["Competitive Dance", NEVER],
  ["Holiday Skate", NEVER],
  // Langley Events Centre (Showpass)
  ["Adult (Ages 19+) Drop In Hockey", plain()],
  ["Senior (Ages 60+) Drop In Hockey", group("seniors", "Senior hockey (60+)")],
  // UBC
  ["Hockey", plain()],
  ["Family Hockey", group("family", "Family hockey")],
  // A title no rule knows keeps its name: a named drop-in.
  ["Masters Hockey - Tuesday 8:00pm", group("named", "Masters hockey")],
  // Never a session
  ["Sub-goalie sign-up", NEVER],
  ["Ball Hockey", NEVER],
  ["Floor Hockey", NEVER],
  ["Learn to Skate", NEVER],
];

describe("sorting names", () => {
  // Every title of the notes' sections 4.1 and 4.2 (and the few of 4.3 to 4.5 that decide a group), as the sources write it.
  const table = (kind: SessionKind, rows: [string, Classified | null][]) => {
    for (const [title, expected] of rows)
      it(`${KIND_LABEL[kind]}: ${title}`, () => {
        expect(classify(VANCOUVER, kind, title)).toEqual(expected);
      });
  };
  describe("Stick and Puck", () => table("stick-puck", STICK_PUCK));
  describe("Drop in", () => table("drop-in", DROP_IN));
});

const SAMPLES = {
  activenet: {
    vancouver: [activenetVancouver, parkBoardActivities],
    westvanrec: [activenetWestVan],
    burnaby: [activenetBurnaby],
    cityofportcoquitlam: [activenetPoco],
  },
  perfectmind: {
    nvrc: [pmNvrcPuck, pmNvrcHockey],
    cityofnewwestminster: [pmNewWestPuck, pmNewWestRing, pmNewWestHockey],
    cityofcoquitlam: [pmCoquitlamPuck, pmCoquitlamHockey],
    cityofportmoody: [pmPortMoody],
    richmondcity: [pmRichmond],
    cityofdelta: [pmDelta],
    cityofsurrey: [pmSurrey],
    tol: [],
  },
} as Record<string, Record<string, unknown[]>>;
const text = (docs: unknown[]) => docs.map((d) => JSON.stringify(d)).join("\n");

describe("the facility and location names", () => {
  /** Every configured name, and the sample that must contain it. */
  const names = () => {
    const found: {
      rink: string;
      kind: SessionKind;
      name: string;
      sample: string;
    }[] = [];
    for (const rink of VANCOUVER.rinks)
      for (const kind of SESSION_KINDS) {
        const config = rinkSource(rink, kind);
        if (!config) continue;
        if (config.adapter === "activenet")
          for (const name of [config.facility, ...(config.aliases ?? [])])
            found.push({
              rink: rink.id,
              kind,
              name,
              sample: text(SAMPLES.activenet?.[config.instance] ?? []),
            });
        if (config.adapter === "perfectmind" && config.location)
          found.push({
            rink: rink.id,
            kind,
            name: config.location,
            sample: text(SAMPLES.perfectmind?.[config.instance] ?? []),
          });
        if (config.adapter === "ubc")
          found.push({
            rink: rink.id,
            kind,
            name: config.location,
            sample: text([ubc]),
          });
      }
    return found;
  };

  it("appear in the matching raw sample, except those the notes alone verified", () => {
    const missing = names()
      .filter((n) => !n.sample.includes(JSON.stringify(n.name).slice(1, -1)))
      .map((n) => `${n.rink}:${n.kind}:${n.name}`);
    expect(missing).toEqual(NOTES_ONLY);
  });

  it("are checked for every rink with a name to match", () => {
    const checked = new Set(names().map((n) => n.rink));
    for (const rink of VANCOUVER.rinks)
      if (
        SESSION_KINDS.some((k) => {
          const c = rinkSource(rink, k);
          return (
            c &&
            (c.adapter === "activenet" ||
              c.adapter === "ubc" ||
              (c.adapter === "perfectmind" && c.location))
          );
        })
      )
        expect(checked.has(rink.id)).toBe(true);
  });

  it("name Canlan and Planet Ice sheets as the samples do", () => {
    const sheets = (id: string) =>
      Object.keys(VANCOUVER.rinks.find((r) => r.id === id)?.surfaces ?? {});
    expect(
      sheets("canlan-north-shore").every((s) =>
        text([dsNorthShore]).includes(s),
      ),
    ).toBe(true);
    expect(
      sheets("canlan-langley").every((s) => text([dsLangley]).includes(s)),
    ).toBe(true);
    expect(text([dsBurnaby, dsMapleRidge, dsDelta])).toContain("Rink");
    expect(sheets("planet-ice-coquitlam")).toEqual([
      "Rink #1",
      "Rink #2",
      "Rink #3",
      "Rink #4",
    ]);
  });
});

describe("Surrey and Delta sheets", () => {
  it("map every surface string of the samples to a plain name, none a code", () => {
    const seen = new Map<string, string>();
    for (const doc of [pmSurrey, pmDelta])
      for (const item of (
        doc as { classes: { Location: string; Facility: string }[] }
      ).classes) {
        const rink = VANCOUVER.rinks.find((r) =>
          SESSION_KINDS.some((k) => {
            const c = rinkSource(r, k);
            return c?.adapter === "perfectmind" && c.location === item.Location;
          }),
        );
        const shown = rink?.surfaces?.[item.Facility];
        expect(shown, `${item.Location}: ${item.Facility}`).toBeDefined();
        seen.set(`${item.Location}: ${item.Facility}`, shown as string);
      }
    expect(Object.fromEntries(seen)).toEqual({
      "Surrey Sport and Leisure Complex - Arenas: SSLCAr - Ice Rink 1 - Zone A":
        "Rink 1 zone A",
      "Surrey Sport and Leisure Complex - Arenas: SSLCAr - Ice Rink 1 - Zone B":
        "Rink 1 zone B",
      "Surrey Sport and Leisure Complex - Arenas: SSLCAr - Ice Rink 2":
        "Rink 2",
      "North Surrey Sport and Ice Complex: NSSIC - Ice Rink 1": "Rink 1",
      "North Surrey Sport and Ice Complex: NSSIC - Ice Rink - Zone 2A":
        "Rink 2 zone A",
      "North Surrey Sport and Ice Complex: NSSIC - Ice Rink - Zone 2B":
        "Rink 2 zone B",
      "Cloverdale Sport and Ice Complex: CSIC - Ice Rink 1": "Rink 1",
      "Cloverdale Sport and Ice Complex: CSIC - Ice Rink - Zone 1A":
        "Rink 1 zone A",
      "Cloverdale Sport and Ice Complex: CSIC - Ice Rink - Zone 1B":
        "Rink 1 zone B",
      "Cloverdale Arena: CAr - Ice Rink": "Rink",
      "Cloverdale Arena: CAr - Ice Rink - Zone A": "Rink zone A",
      "Cloverdale Arena: CAr - Ice Rink - Zone B": "Rink zone B",
      "Newton Arena: NAr - Ice Rink": "",
      "South Surrey Arena: SSAr - Ice Rink": "",
      "Ladner Leisure Centre: LLC Arena Ice": "",
      "North Delta Recreation Centre & Outdoor Pool: NDRC Arena Ice": "",
      "South Delta Recreation Centre: SDRC Arena Ice": "",
      "Sungod Recreation Centre: SRC Arena Ice": "",
    });
  });
});

describe("Park Board recurring hockey", () => {
  const adapter = ADAPTERS.activenet;
  const list = parkBoardActivities.body.activity_items;
  const read = (calendar = parkBoardMeetings) =>
    adapter.parse(
      VANCOUVER.rinks,
      adapter.merge?.([
        JSON.stringify(parkBoardActivities),
        JSON.stringify(calendar),
      ]) ?? "",
      VANCOUVER,
      ["drop-in"],
    );

  it("sends one calendar read with series from every search page", () => {
    const search = planPack(VANCOUVER, {
      from: "2026-12-11",
      to: "2026-12-26",
    }).find((r) => r.seriesCalendar);
    if (!search) throw new Error("Missing Park Board calendar");
    const page = (page_number: number, items: typeof list) =>
      JSON.stringify({
        headers: {
          response_code: "0000",
          page_info: { total_page: 2, page_number },
        },
        body: { activity_items: items },
      });
    const second = adapter.next?.(search, page(1, list.slice(0, 8)));
    if (!second) throw new Error("Missing second search page");
    const calendar = adapter.next?.(second, page(2, list.slice(8)));
    if (!calendar) throw new Error("Missing occurrence request");
    expect(new URL(calendar.url).pathname).toBe(
      "/vancouver/rest/onlinecalendar/multicenter/events",
    );
    const expected = list
      .filter((i) => i.date_range_end && /fun hockey/i.test(i.name))
      .map((i) => i.id);
    expect(JSON.parse(calendar.body ?? "{}")).toMatchObject({
      activity_ids: expected,
      calendar_id: 3,
      center_ids: [9, 22, 23, 24, 25, 26, 27, 28],
      display_all: 1,
    });
    expect(
      adapter.next?.(calendar, JSON.stringify(parkBoardMeetings)),
    ).toBeNull();
  });

  it("uses published meeting dates, preserves ordinary sessions and omits series-level capacity", () => {
    const sessions = read();
    const weekly = sessions.filter((s) => s.ref.includes(":"));
    expect(weekly).toHaveLength(
      parkBoardMeetings.body.center_events.reduce(
        (sum, c) => sum + c.events.length,
        0,
      ),
    );
    expect(weekly.every((s) => s.spots === undefined)).toBe(true);
    expect(
      weekly.some(
        (s) => s.rinkId === "killarney-arena" && s.group === "family",
      ),
    ).toBe(true);
    expect(
      weekly.filter((s) => s.group === "fun").map((s) => s.startsAt),
    ).toEqual(
      ["2026-12-10", "2026-12-17"].map((date) =>
        zonedEpoch(date, "19:15:00", VANCOUVER.timeZone),
      ),
    );
    const fewer = structuredClone(parkBoardMeetings);
    const rink = fewer.body.center_events.find(
      (c) => c.center_name === "*Sunset Rink",
    );
    if (!rink) throw new Error("Missing Sunset");
    rink.events = rink.events.filter(
      (e) =>
        e.event_item_id !== 641222 || !e.start_time.startsWith("2026-12-17"),
    );
    rink.total = rink.events.length;
    expect(read(fewer).filter((s) => s.group === "fun")).toHaveLength(1);
    expect(
      sessions.some(
        (s) => s.rinkId === "west-end-arena" && !s.ref.includes(":"),
      ),
    ).toBe(true);
    rink.total++;
    expect(() => read(fewer)).toThrow("calendar center or meetings");
  });
});

describe("the plan", () => {
  it("requests what the golden plan says", () => {
    const plan = planPack(VANCOUVER, { from: "2026-12-14", to: "2026-12-27" });
    expect(JSON.parse(JSON.stringify(plan))).toEqual(golden);
  });

  it("sends one ActiveNet search for both kinds where an instance asks the same of each", () => {
    const plan = planPack(VANCOUVER, { from: "2026-12-14", to: "2026-12-27" });
    const kindsOf = (instance: string) =>
      plan
        .filter((r) => r.url.includes(`/${instance}/rest/`))
        .map((r) => r.kinds);
    expect(kindsOf("burnaby")).toEqual([["stick-puck", "drop-in"]]);
    expect(kindsOf("cityofportcoquitlam")).toEqual([["stick-puck", "drop-in"]]);
    // The searches that differ by keyword stay one per kind.
    expect(kindsOf("vancouver")).toEqual([["stick-puck"], ["drop-in"]]);
    expect(kindsOf("westvanrec")).toEqual([["stick-puck"], ["drop-in"]]);
  });

  it("asks only the hosts of the sites the notes name", () => {
    const hosts = [...packHosts(VANCOUVER).values()].flatMap((set) => [...set]);
    expect(new Set(hosts)).toEqual(
      new Set([
        "api.daysmartrecreation.com",
        "recreation.ubc.ca",
        "www.showpass.com",
        "nvrc.perfectmind.com",
        "cityofnewwestminster.perfectmind.com",
        "cityofcoquitlam.perfectmind.com",
        "cityofportmoody.perfectmind.com",
        "richmondcity.perfectmind.com",
        "cityofdelta.perfectmind.com",
        "cityofsurrey.perfectmind.com",
        "tol.perfectmind.com",
        "anc.ca.apm.activecommunities.com",
      ]),
    );
  });
});

// The fake sites: each adapter's requests answered from the fixtures.
const DAYSMART = "api.daysmartrecreation.com";
const ANC = "anc.ca.apm.activecommunities.com";
type Call = { host: string; path: string; method: string };
const calls: Call[] = [];

const activenetDocs: Record<
  string,
  { headers: { page_info: Record<string, unknown> }; body: unknown }
> = {
  vancouver: activenetVancouver,
  westvanrec: activenetWestVan,
  burnaby: activenetBurnaby,
  cityofportcoquitlam: activenetPoco,
};
/**
 * Pages of 20 that each ActiveNet search spans over the feed's 15-day range. The notes count records for one week
 * (Vancouver puck 15, hockey 68; West Vancouver puck 4, hockey 27; Burnaby 33; Port Coquitlam 26), scaled by 15/7.
 */
const ACTIVENET_PAGES: Record<string, number> = {
  "vancouver:puck": 2,
  // All eight rink centers cut the public 15-day search from four pages to three.
  // Keep seven list pages as the peak-case fixture, plus its batched calendar read.
  "vancouver:hockey": 7,
  "westvanrec:puck": 1,
  "westvanrec:hockey": 3,
  "burnaby:": 4,
  "cityofportcoquitlam:": 3,
};
const pmByService: Record<string, unknown> = {
  "1bde64a3-89e3-40dd-acf5-6de7faacb795": pmNvrcPuck,
  "5e3e7376-e943-43c3-96ba-c46cc62eb89d": pmNvrcHockey,
  "4664a36e-8e3a-4b31-be45-4eea35e131c4": pmNewWestRing,
  "7e1e0c81-0008-40fc-8206-c1c52b49ad6d": pmNewWestPuck,
  "ac8a5836-e562-4388-9c90-4b25572d2460": pmNewWestHockey,
  "de538195-bc6f-4de8-95c0-f38c64f42488": pmCoquitlamPuck,
  "68601afe-db4d-47a0-b055-205dd1059d0b": pmCoquitlamHockey,
};
const pmByInstance: Record<string, unknown> = {
  cityofportmoody: pmPortMoody,
  richmondcity: pmRichmond,
  cityofdelta: pmDelta,
  cityofsurrey: pmSurrey,
  tol: { classes: [] },
};
const dsByFacility: Record<string, unknown> = {
  "canlan:8": dsNorthShore,
  "canlan:2": dsLangley,
  "canlan:1": dsBurnaby,
  "planetice:3": dsMapleRidge,
  "planetice:4": dsMapleRidge,
  "planetice:5": dsDelta,
};

/** One page of a paged document: the first page is the fixture, any later one is empty and says the list ends past any range. */
function pmPage(doc: unknown, from: string | null): unknown {
  const full = doc as {
    nextKey?: string;
    classes?: unknown[];
    courses?: unknown[];
  };
  if (from !== null && from === full.nextKey)
    return { classes: [], nextKey: "2027-06-01" };
  return full;
}

function fakeSite(
  input: Parameters<typeof fetch>[0],
  init?: RequestInit,
): Response {
  const url = new URL(String(input instanceof Request ? input.url : input));
  const method = init?.method ?? "GET";
  calls.push({ host: url.hostname, path: url.pathname, method });
  if (url.pathname === "/robots.txt")
    // ActiveNet's robots.txt redirects to an http front page: the host has no file.
    return url.hostname === ANC
      ? new Response("", {
          status: 301,
          headers: { Location: "http://www.activecommunities.com" },
        })
      : new Response("User-agent: *\nAllow: /\n");
  if (url.hostname === ANC) {
    if (method === "GET") return new Response(activenetHandshake);
    if (url.pathname.endsWith("/onlinecalendar/multicenter/events"))
      return Response.json(parkBoardMeetings);
    const instance = url.pathname.split("/")[1] ?? "";
    const doc = activenetDocs[instance];
    if (!doc) throw new Error(`Unexpected ActiveNet request ${url.href}`);
    const headers = new Headers(init?.headers);
    const page = JSON.parse(headers.get("page_info") ?? "{}").page_number ?? 1;
    const keyword: string =
      JSON.parse(String(init?.body)).activity_search_pattern
        ?.activity_keyword ?? "";
    const pages = ACTIVENET_PAGES[`${instance}:${keyword}`];
    if (pages === undefined)
      throw new Error(`Unexpected ActiveNet search ${instance}:${keyword}`);
    return Response.json({
      headers: {
        ...doc.headers,
        page_info: {
          ...doc.headers.page_info,
          page_number: page,
          total_page: pages,
        },
      },
      body: page === 1 ? doc.body : { activity_items: [] },
    });
  }
  if (url.hostname.endsWith(".perfectmind.com")) {
    if (method === "GET") return new Response(pmHandshake);
    const form = new URLSearchParams(String(init?.body));
    const instance = url.hostname.split(".")[0] ?? "";
    const doc =
      pmByService[form.get("values[0][Value]") ?? ""] ?? pmByInstance[instance];
    if (!doc) throw new Error(`Unexpected PerfectMind request ${url.href}`);
    return Response.json(pmPage(doc, form.get("dateString")));
  }
  if (url.hostname === "api.daysmartrecreation.com") {
    // League games: no teams, no games.
    if (url.searchParams.get("filter[event_type_id]") === "g")
      return Response.json({
        data: [],
        included: [],
        meta: { page: { "current-page": 1, "last-page": 1 } },
      });
    const doc =
      dsByFacility[
        `${url.searchParams.get("company")}:${url.searchParams.get("filter[resource.facility_id]")}`
      ];
    if (!doc) throw new Error(`Unexpected DaySmart request ${url.href}`);
    return Response.json({
      ...(doc as object),
      meta: { page: { "current-page": 1, "last-page": 1 } },
    });
  }
  if (url.hostname === "recreation.ubc.ca") return Response.json(ubc);
  if (url.hostname === "www.showpass.com")
    return Response.json({ ...showpass, next: null });
  throw new Error(`Unexpected request ${url.href}`);
}

const START = Date.parse("2026-12-01T16:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const feed = () =>
  env.RINK_FEEDS.getByName("vancouver") as DurableObjectStub<RinkFeed>;

/** Arms the real feed for these rinks and runs its alarms up to the requested time. */
async function runFeed(
  monday: string,
  from: number,
  followed: string[],
  {
    tracked = [],
    until = from + DAY,
  }: { tracked?: string[]; until?: number } = {},
) {
  vi.setSystemTime(from);
  calls.length = 0;
  outbound.mockImplementation(async (input, init) => fakeSite(input, init));
  await runInDurableObject(feed(), (instance) => {
    (instance as unknown as { env: object }).env = {
      ...(instance as unknown as { env: object }).env,
      RINK_FETCH: "on",
    };
  });
  await feed().week(monday, { serverId: "followed-server", rinks: followed });
  for (const [i, company] of tracked.entries())
    await feed().registerTeam({
      serverId: "followed-server",
      company,
      teamId: 100 + i,
    });
  await runInDurableObject(feed(), async (instance, state) => {
    for (let i = 0; i < 3000; i++) {
      const at =
        (await state.storage.getAlarm()) === null
          ? null
          : (state.storage.kv.get<number>("alarmAt") ?? null);
      if (at === null || at > until) return;
      if (at > Date.now()) vi.setSystemTime(at);
      await state.storage.deleteAlarm();
      await instance.alarm();
    }
    throw new Error("The feed never settled");
  });
}

const perHost = () => {
  const counts = new Map<string, number>();
  for (const call of calls)
    counts.set(call.host, (counts.get(call.host) ?? 0) + 1);
  return counts;
};
const failing = () =>
  runInDurableObject(feed(), (_i, state) =>
    state.storage.sql
      .exec<{
        rink_id: string;
        kind: string;
        failures: number;
        last_error: string | null;
        last_success: number | null;
      }>(
        "SELECT rink_id, kind, failures, last_error, last_success FROM rink_kinds ORDER BY rink_id, kind",
      )
      .toArray(),
  );

/** The caps the day keeps, with 40% to spare: the pack's requests, the ActiveNet host's and every other host's. */
const expectCaps = () => {
  const counts = perHost();
  const cap = VANCOUVER.hostDaily?.hosts?.[ANC] ?? 0;
  expect(calls.length).toBeLessThanOrEqual(VANCOUVER.dailyBudget * 0.6);
  expect(counts.get(ANC) ?? 0).toBeLessThanOrEqual(cap * 0.6);
  for (const [host, n] of counts)
    if (host !== ANC) expect(n, host).toBeLessThanOrEqual(40);
};
const dataHosts = () =>
  new Set(calls.filter((c) => c.path !== "/robots.txt").map((c) => c.host));
const hostsOf = (ids: string[]) =>
  new Set(
    [
      ...packHosts({
        ...VANCOUVER,
        rinks: VANCOUVER.rinks.filter((r) => ids.includes(r.id)),
      }).values(),
    ].flatMap((set) => [...set]),
  );

describe("a simulated day with every rink followed", () => {
  it("stays inside the budget and the per-site caps, starves no site and leaves no source failing", async () => {
    await runFeed(
      "2026-11-30",
      START,
      VANCOUVER.rinks.map((r) => r.id),
    );
    const rows = await failing();
    expectCaps();
    for (const host of hostsOf(VANCOUVER.rinks.map((r) => r.id)))
      expect(dataHosts().has(host), `${host} was asked for data`).toBe(true);
    // ActiveNet's robots.txt is a redirect to a front page: one request, then the host is read.
    expect(
      calls.filter((c) => c.host === ANC && c.path === "/robots.txt"),
    ).toHaveLength(1);
    expect(dataHosts().has(ANC)).toBe(true);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((r) => r.failures > 0 || r.last_error !== null)).toEqual(
      [],
    );
    expect(rows.filter((r) => r.last_success === null)).toEqual([]);
  });
});

describe("a simulated day with a team tracked on every DaySmart company", () => {
  it("never reaches the DaySmart host limit and stays inside the budget", async () => {
    const onDaySmart = VANCOUVER.rinks.filter((r) =>
      SESSION_KINDS.some((kind) => rinkSource(r, kind)?.adapter === "daysmart"),
    );
    const all = onDaySmart.map((r) => r.id);
    const companies = [
      ...new Set(
        onDaySmart.flatMap((r) =>
          SESSION_KINDS.flatMap((kind) => {
            const source = rinkSource(r, kind);
            return source?.adapter === "daysmart" ? [source.company] : [];
          }),
        ),
      ),
    ];
    expect(companies.sort()).toEqual(["canlan", "planetice"]);
    await runFeed("2026-11-30", START, all, { tracked: companies });
    const sent = perHost().get(DAYSMART) ?? 0;
    expect(sent).toBeLessThanOrEqual(
      (VANCOUVER.hostDaily?.hosts?.[DAYSMART] ?? 0) * 0.6,
    );
    expect(calls.length).toBeLessThanOrEqual(VANCOUVER.dailyBudget * 0.6);
    const rows = await failing();
    expect(rows.filter((r) => r.failures > 0 || r.last_error !== null)).toEqual(
      [],
    );
  });
});

describe("a simulated day with one region followed", () => {
  it("asks only that region's sites, inside the caps", async () => {
    const north = followedRinks(VANCOUVER, {
      follow: { all: false, regions: ["north-shore"], rinks: [] },
    }).map((r) => r.id);
    expect(north.length).toBeGreaterThan(0);
    await runFeed("2026-11-30", START, north);
    const wanted = hostsOf(north);
    expect(wanted.size).toBeGreaterThan(1);
    expect(dataHosts()).toEqual(wanted);
    expect(new Set(calls.map((c) => c.host))).toEqual(wanted);
    expectCaps();
    const rows = await failing();
    expect(
      new Set(
        rows.filter((r) => r.last_success !== null).map((r) => r.rink_id),
      ),
    ).toEqual(new Set(north));
    expect(rows.filter((r) => r.failures > 0 || r.last_error !== null)).toEqual(
      [],
    );
  });
});

describe("a simulated day with nothing followed", () => {
  it("fetches nothing for a server that has just chosen Vancouver", async () => {
    const follow = defaultFollow(VANCOUVER);
    expect(follow.all).toBe(false);
    const none = followedRinks(VANCOUVER, { follow }).map((r) => r.id);
    expect(none).toEqual([]);
    await runFeed("2026-11-30", START, none);
    expect(calls).toEqual([]);
  });
});

describe("the listing horizon of a PerfectMind site", () => {
  it("says Not listed yet for a week the site has not listed, not that there is no Stick and Puck", async () => {
    // A week later, so the fetched range reaches the week of 21 December.
    const now = Date.parse("2026-12-07T16:00:00Z");
    const until = now + 3_600_000;
    const rinkId = "surrey-sport-leisure-complex";
    await runFeed("2026-12-07", now, [rinkId], { until });
    expect(dataHosts()).toEqual(new Set(["cityofsurrey.perfectmind.com"]));
    vi.setSystemTime(until);
    const monday = "2026-12-21";
    const snapshot = await feed().week(monday);
    const rink = VANCOUVER.rinks.find((r) => r.id === rinkId);
    const status = snapshot.rinks.find(
      (r) => r.id === rinkId && r.kind === "stick-puck",
    );
    if (!rink || !status) throw new Error("Surrey is missing from the week");
    // The Surrey sample lists through 15 December.
    expect(status.listedTo).toBe("2026-12-15");
    const week: ArenaWeek = {
      pack: VANCOUVER,
      rink,
      kind: "stick-puck",
      titled: false,
      monday,
      today: "2026-12-07",
      now,
      sessions: snapshot.sessions.filter((s) => s.kind === "stick-puck"),
      status,
      going: new Map(),
      goalies: new Map(),
    };
    expect(horizonOf(status, monday, week.today)).toEqual({
      state: "not-listed",
    });
    const shown: string[] = [];
    const visit = (node: unknown) => {
      if (!node || typeof node !== "object") return;
      const part = node as Record<string, unknown>;
      if (part.type === 10) shown.push(String(part.content));
      for (const child of (part.components as unknown[]) ?? []) visit(child);
      visit(part.accessory);
    };
    arenaMessage(
      week,
      1,
      1,
      dayBlocks(week).map((b) => b.date),
    )?.components?.forEach(visit);
    expect(shown).toContain("Not listed yet");
    expect(shown.some((l) => l.startsWith("No Stick and Puck"))).toBe(false);
  });
});

describe("a rink with one sheet", () => {
  it("shows no surface name in its days", async () => {
    const single = [
      "ladner-leisure-centre",
      "north-delta-rec-centre",
      "south-delta-rec-centre",
      "sungod-rec-centre",
      "newton-arena",
      "south-surrey-arena",
    ];
    expect(
      single.filter((id) => !VANCOUVER.rinks.some((r) => r.id === id)),
    ).toEqual([]);
    await runFeed("2026-11-30", START, single);
    let days = 0;
    for (const monday of ["2026-11-30", "2026-12-07"]) {
      vi.setSystemTime(START + 3_600_000);
      const snapshot = await feed().week(monday);
      for (const rink of VANCOUVER.rinks.filter((r) => single.includes(r.id)))
        for (const kind of SESSION_KINDS) {
          const status = snapshot.rinks.find(
            (r) => r.id === rink.id && r.kind === kind,
          );
          if (!status) continue;
          const sessions = snapshot.sessions.filter(
            (s) => s.rinkId === rink.id && s.kind === kind,
          );
          expect(sessions.filter((s) => s.surface !== undefined)).toEqual([]);
          const week: ArenaWeek = {
            pack: VANCOUVER,
            rink,
            kind,
            titled: false,
            monday,
            today: "2026-11-30",
            now: START,
            sessions,
            status,
            going: new Map(),
            goalies: new Map(),
          };
          for (const block of dayBlocks(week)) {
            days += 1;
            expect(block.text).not.toMatch(/Rink|Arena Ice/);
          }
        }
    }
    expect(days).toBeGreaterThan(0);
  });
});
