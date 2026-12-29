import { describe, expect, it } from "vitest";
import type { Product } from "../src/core/app-names";
import {
  namedFrame,
  placeBeside,
  placeName,
  waitHead,
} from "../src/shell/place-names";
import { rallyPlaces } from "../web/apps/gameday/places";
import { homeSides } from "../web/apps/home/sides";
import { officePlaces } from "../web/apps/office/places";
import { stridePlaces } from "../web/apps/player/places";
import { grindPlaces } from "../web/apps/sharpening/places";

type Values = Record<string, string | undefined>;
const link = (path: string, values: Values = {}) =>
  `${path}?${new URLSearchParams(
    Object.entries({ guild: "1", ...values }).filter(
      (pair): pair is [string, string] => pair[1] !== undefined,
    ),
  )}`;
const player = {
  team: true,
  sharpening: true,
  ice: true,
  phone: true,
  registered: true,
  rostered: true,
  messages: true,
  number: "8",
  trainingTeam: "t1",
  games: [],
  when: () => "Today",
  link,
};
const captain = {
  team: "t1",
  coaching: true,
  calendar: { view: "calendar" },
  link,
};
const administrator = {
  administrator: true,
  manager: true,
  operator: true,
  scheduler: true,
  enabledModules: ["team", "sharpening", "stick-puck"] as const,
};
type Row = { name: string; to?: unknown };
/** The menu's name beside the banner's, for the places in which the two are not one. A side opens
 * over a page that stands, the guide is another site's, Training is one place with sections, and the
 * goalies' page is headed by what it trains. */
const apart = (app: Product, rows: readonly Row[], plain = false) =>
  rows.flatMap(({ name, to }) => {
    if (typeof to !== "string" || /^(\?|\/docs\/)/.test(to)) return [];
    const said = placeName(app, to, plain);
    return said === name ||
      (said === "Training" && /\/hone\?/.test(to)) ||
      (name === "Goalies" && said === "OnIce Training")
      ? []
      : [[name, said]];
  });

describe("the name of a page that is on its way", () => {
  it.each(["plus", "basic", "off"] as const)("is the menu's: %s", (level) => {
    const plain = level !== "plus";
    expect(apart("player", stridePlaces(player, level), plain)).toEqual([]);
    expect(apart("gameday", rallyPlaces(captain, level), plain)).toEqual([]);
  });

  it("is the menu's where no plan changes the menu", () => {
    expect(
      apart("sharpening", grindPlaces(link, undefined, {}).entries),
    ).toEqual([]);
    expect(
      apart(
        "dashboard",
        officePlaces(
          {
            ...administrator,
            enabledModules: [...administrator.enabledModules],
          },
          link,
        ).entries,
      ),
    ).toEqual([]);
  });

  it.each([
    ["dashboard", "/", "This week"],
    ["dashboard", "/setup", "Setup"],
    ["dashboard", "/league/seasons/s1", "Season"],
    ["dashboard", "/platform", "Servers"],
    ["dashboard", "/platform/servers/100", "Server"],
    ["dashboard", "/platform/servers/100/credits", "Credits"],
    ["dashboard", "/platform/accounts", "Accounts"],
    ["dashboard", "/platform/accounts/100", "Account"],
    ["dashboard", "/platform/film", "Film"],
    ["dashboard", "/platform/audit", "Audit"],
    ["dashboard", "/platform/promotion", "Promotions"],
    ["sharpening", "/s/0123456789AB", "Label"],
    ["gameday", "/apps/gameday/team/hone?section=findings", "Reviews"],
    ["launcher", "/apps?from=app", "My apps"],
  ] as const)("is the page's own on %s %s", (app, path, name) => {
    expect(placeName(app, path)).toBe(name);
  });

  it("is the app's where the address does not tell", () => {
    expect(placeName("player", "/apps/player/elsewhere")).toBe("Stride");
    expect(placeName("launcher", "/")).toBe("Sharpen");
  });

  it.each(["constructor", "toString", "__proto__"])(
    "is never what every object inherits: %s",
    (word) => {
      expect(placeName("player", `/apps/player/schedule?kit=${word}`)).toBe(
        "Calendar",
      );
      expect(placeName("player", `/apps/player/games?segment=${word}`)).toBe(
        "Upcoming",
      );
      expect(placeName("gameday", `/apps/gameday/g1?tab=${word}`)).toBe("Game");
      expect(placeName("sharpening", `/apps/sharpening${word}`)).toBe("Grind");
    },
  );

  it("is left out of the wait for training, which not every team calls the same", () => {
    expect(waitHead("player", "/apps/player/hone")[0]).toBe("");
    expect(waitHead("player", "/apps/player/schedule")[0]).toBe("Calendar");
  });

  it("goes into the saved frame", () => {
    expect(
      namedFrame('<span class="pending__name" data-run="4"></span>', "Next", 2),
    ).toBe('<span class="pending__name" data-run="2">Next</span>');
    expect(
      namedFrame(
        '<span class="pending__name" data-run="4"></span>',
        "My apps",
        3,
        true,
      ),
    ).toBe(
      '<span class="pending__name" data-run="3" data-beside>My apps</span>',
    );
  });

  it("knows from the address that a side of Home will stand beside", () => {
    for (const side of Object.keys(homeSides))
      expect(placeBeside("launcher", `/apps?guild=1&side=${side}`)).toBe(true);
    expect(placeBeside("launcher", "/apps?guild=1")).toBe(false);
    expect(placeBeside("launcher", "/apps?side=toString")).toBe(false);
    expect(placeBeside("player", "/apps/player?side=profile")).toBe(false);
  });
});

describe("the head a section of the training page waits under", () => {
  it.each([
    ["onice", "OnIce Training", "accent"],
    ["onice&role=goalie", "OnIce Training", "accent"],
    ["goalies", "OnIce Training", "accent"],
    ["goalies&detail=findings", "Reviews", "steel"],
    ["away", "TrainAway Training", "teal"],
    ["plan", "My plan", "accent"],
    ["shared", "Shared plans", "accent"],
    ["coaching", "Reviews", "teal"],
    ["focus", "My focus", "teal"],
    ["development", "Skill plan", "teal"],
    ["path&detail=edges", "OnIce Training", "accent"],
    ["ice", "Open ice", "teal"],
    ["scrimmages", "Reviews", "steel"],
    ["scrimmages&detail=3", "Scrimmages", "teal"],
    ["scrimmages&replay=12", "Game film", "black"],
    ["watch", "Reviews", "steel"],
    ["watch&subject=club-abc", "Reviewed clips", "teal"],
    ["replays", "Reviews", "steel"],
    ["replays&replay=12", "Game film", "black"],
    ["prep", "Game prep", "teal"],
    ["review", "Reviews", "steel"],
    ["reviews", "Reviews", "steel"],
    ["example&detail=a", "Reviews", "steel"],
    ["camera&game=g", "Behind the net", "teal"],
    ["reviews&half=do", "Reviews", "teal"],
    ["privacy", "", "teal"],
    ["nothing", "", "accent"],
    ["constructor", "", "accent"],
  ])("Stride ?section=%s", (section, name, paint) => {
    expect(waitHead("player", `/apps/player/hone?section=${section}`)).toEqual([
      name,
      paint,
    ]);
  });

  it("names the goalies' page of a team without Hone+", () => {
    for (const section of ["goalies", "onice&role=goalie"])
      expect(
        waitHead("player", `/apps/player/hone?section=${section}`, true),
      ).toEqual(["Goalie training", "accent"]);
  });

  it.each([
    ["plan", "Group plan"],
    ["focus", "Game focus"],
    ["prep", "Scouting"],
    ["players", "Reviews"],
    ["away", "Training"],
  ])("Rally ?section=%s", (section, name) => {
    expect(
      waitHead("gameday", `/apps/gameday/team/hone?section=${section}`)[0],
    ).toBe(name === "Training" ? "" : name);
  });

  it("is the overview's for a team that does not have the page", () => {
    const at = (section: string) =>
      waitHead("player", `/apps/player/hone?section=${section}`, true);
    expect(at("coaching")).toEqual(["", "accent"]);
    expect(at("onice")).toEqual(["OnIce Training", "accent"]);
  });
});
