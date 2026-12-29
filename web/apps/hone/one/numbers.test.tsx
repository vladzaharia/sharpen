import { renderToStaticMarkup as draw } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Film } from "../../../../src/team/film-types";
import { Numbers } from "./numbers";

vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./numbers.css?url", () => ({ default: "/numbers.css" }));

const film = {
  number: 24,
  role: "skater",
  url: "",
  seconds: 720,
  shifts: 15,
  longest: 62,
  goalsFor: 4,
  goalsAgainst: 1,
  offensive: 54,
  neutral: 22,
  defensive: 24,
  partners: [],
} as unknown as Film;
const line = {
  goalie: false,
  goals: 2,
  assists: 1,
  points: 3,
  pim: 0,
  saves: 0,
  goalsAgainst: 0,
};
const names = (html: string) =>
  [...html.matchAll(/<dt>([^<]+)/g)].map(([, name]) => name);

describe("the numbers of a date", () => {
  it("stand in one order with the ice from the left to the right", () => {
    expect(
      names(
        draw(
          <Numbers
            film={film}
            line={line}
            distance={212.4}
            control={[{ label: "On puck", value: "8 s" }]}
          />,
        ),
      ),
    ).toEqual([
      "Ice time",
      "Shifts",
      "Goals–assists",
      "Shift length",
      "Longest shift",
      "Distance a minute",
      "Goals while on",
      "Points",
      "Penalty minutes",
      "On puck",
      "Own zone",
      "Neutral",
      "Their zone",
    ]);
  });

  it("leave out what was not measured", () => {
    const html = draw(<Numbers film={film} />);
    expect(html).not.toContain("Goals–assists");
    expect(html).not.toContain("Distance a minute");
    expect(draw(<Numbers />)).toBe("");
  });

  it("have saves and goals against for a goalie", () => {
    const html = draw(
      <Numbers
        film={{ ...film, role: "goalie" } as Film}
        line={{ ...line, goalie: true, saves: 31, goalsAgainst: 2 }}
      />,
    );
    expect(html).toMatch(/Saves<\/dt><dd>31/);
    expect(html).toMatch(/Goals against<\/dt><dd>2/);
    expect(html).not.toContain("Goals while on");
    expect(html).not.toContain("Points");
  });

  it("hold their room while they are read, and give way to a question", () => {
    expect(names(draw(<Numbers waiting />))).toHaveLength(6);
    const html = draw(<Numbers film={film} dispute={<p>Jersey reported</p>} />);
    expect(html).toBe("<p>Jersey reported</p>");
  });
});
