import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Film } from "../../../../src/team/film-types";
import { Overview } from "./overview";

const report: Film = {
  number: 0,
  role: "skater",
  url: "",
  seconds: 605,
  shifts: 9,
  longest: 102,
  goalsFor: 4,
  goalsAgainst: 3,
  partners: [],
};
function values(markup: string) {
  return Array.from(markup.matchAll(/<strong>([^<]+)<\/strong>/g), (m) => m[1]);
}

describe("on-ice summary", () => {
  it("uses report totals and keeps shift counts off a goalie's report", () => {
    const skater = renderToStaticMarkup(<Overview report={report} />);
    expect(skater).toContain("Video estimates · #0");
    expect(values(skater)).toEqual(["10:05", "9", "4", "3"]);
    const goalie = renderToStaticMarkup(
      <Overview report={{ ...report, role: "goalie" }} />,
    );
    expect(values(goalie)).toEqual(["10:05", "4", "3"]);
    expect(goalie).not.toContain("Shifts");
  });
  it("counts plays by recorded clock even if the playback cue is earlier", () => {
    const html = renderToStaticMarkup(
      <Overview
        report={report}
        scope={{ start: 45, end: 87 }}
        shift={0}
        goals={[
          { at: 44.9, forTeam: false },
          { at: 45, watchAt: 36, forTeam: true },
          { at: 61, watchAt: 59, forTeam: true },
          { at: 77, forTeam: false },
          { at: 87, watchAt: 79, forTeam: false },
        ]}
      />,
    );
    expect(html).toContain("Shift 1 · #0");
    expect(values(html)).toEqual(["0:42", "2", "1"]);
  });
});
