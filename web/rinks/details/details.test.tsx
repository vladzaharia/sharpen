import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RINK_GUIDES } from "../../../src/core/rink-guides";
import { SEATTLE } from "../../../src/stick-puck/packs/seattle";
import { scheduleLink } from "../league";
import { sources } from "../sources";
import { activities } from "./hockey";
import { Hockey, Hours, Services, Travel } from "./index";
import { travel } from "./travel";

describe("Seattle player guides", () => {
  it("offers practices and drop-ins only where the Seattle schedule supports them", () => {
    for (const guide of RINK_GUIDES) {
      const rink = SEATTLE.rinks.find((item) => item.name === guide.name);
      const list = activities[guide.id];
      const kinds = new Set(list.map((activity) => activity.kind));
      expect(kinds.size, guide.id).toBe(list.length);
      expect(kinds.has("stick-puck"), guide.id).toBe(Boolean(rink?.source));
      expect(kinds.has("drop-in"), guide.id).toBe(Boolean(rink?.dropIn));
      expect(kinds.has("game"), guide.id).toBe(true);
      for (const item of list) {
        expect(new URL(item.action.href).protocol).toBe("https:");
        expect(new Set(item.bag).size).toBe(item.bag.length);
      }
    }
  });
  it("keeps practice tickets separate from game schedules", () => {
    for (const rink of ["kirkland", "renton", "snoqualmie"] as const) {
      const sessions = activities[rink];
      const schedule = SEATTLE.rinks.find(
        (item) => item.id === `snoking-${rink}`,
      );
      expect(
        sessions.find((item) => item.kind === "drop-in")?.action.href,
      ).toBe(schedule?.dropInUrl);
      expect(
        sessions.find((item) => item.kind === "stick-puck")?.action.href,
      ).toBe(schedule?.url);
    }
    expect(
      activities["kent-valley"].find((item) => item.kind === "stick-puck")
        ?.action.href,
    ).toContain("/sub-stick-and-puck-sessions/");
    for (const id of ["angel", "showare"] as const) {
      expect(activities[id]).toMatchObject([
        { kind: "game", action: { href: scheduleLink } },
      ]);
    }
  });
  it("distinguishes sources in each section, including the two Everett league listings", () => {
    for (const { id } of RINK_GUIDES) {
      const headings = sources[id].map(([heading]) => heading);
      expect(new Set(headings).size, id).toBe(headings.length);
      for (const [heading, references] of sources[id]) {
        const labels = references.map(([label]) => label);
        expect(new Set(labels).size, `${id} ${heading}`).toBe(labels.length);
      }
    }
  });
  it("takes players to the correct end of the Everett complex by every mode", () => {
    for (const mode of ["drive", "transit", "walk", "bike"] as const) {
      expect(travel.everett[mode].at(-1)?.[0]).toBe("Hewitt and Broadway");
      expect(travel.angel[mode].at(-1)?.[0]).toBe("Hewitt and Oakes");
      expect(travel.angel[mode].at(-1)?.[1]).toMatch(/organizer/);
    }
  });
  it("renders every guide with packing controls, operating hours and a transit reference", () => {
    for (const { id } of RINK_GUIDES) {
      const hockey = renderToStaticMarkup(<Hockey id={id} select={() => {}} />);
      expect(hockey).toContain('type="checkbox"');
      expect(hockey.includes('type="radio"')).toBe(activities[id].length > 1);
      expect(hockey).toContain(activities[id][0].action.href);
      expect(renderToStaticMarkup(<Hours id={id} />)).toContain("Pacific time");
      expect(renderToStaticMarkup(<Services id={id} />)).toContain(
        "Step-free access",
      );
      expect(renderToStaticMarkup(<Travel id={id} mode="transit" />)).toContain(
        'href="https://',
      );
    }
  });
});
