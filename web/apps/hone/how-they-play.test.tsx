import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { keyOf } from "../../../src/team/coaching/report-key";
import type { HoneData } from "../../../src/team/coaching/view";
import { HowTheyPlay } from "./how-they-play";
import { honeEntry, reviewLink } from "./links";
import type { Surface } from "./review/model";
import { reportLink } from "./review/report-model";
import type { Desk } from "./video/api";
import { SavedReports } from "./video/scout-depth";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
});

type Skating = NonNullable<
  NonNullable<HoneData["evidence"]>["skating"]
>[number];
const club = '["league","hogs"]';
const figure = (id: string, value: unknown, minutes = 14) =>
  ({ id, value, minutes }) as Extract<
    Skating,
    { state: "figures" }
  >["theirs"][number];
const theirs = [
  figure("shift", 65),
  figure("gap", 32),
  figure("length", 71),
  figure("faceoffs", [0.31, 0.22, 0.47]),
];
const entry = (over: Partial<Skating> = {}) =>
  ({
    id: club,
    name: "Ice Hogs",
    state: "figures",
    game: { at: 1797800400, vs: "Bears" },
    theirs,
    ...over,
  }) as Skating;
const data = (skating?: Skating[]) =>
  ({
    name: "Blue Team",
    timeZone: "America/Los_Angeles",
    hone: true,
    plus: true,
    evidence: { skating, scouts: [] },
  }) as unknown as HoneData;
const render = (skating?: Skating[]) =>
  renderToStaticMarkup(
    <HowTheyPlay
      surface={{ data: data(skating), color: "#ffca46" } as Surface}
      id={club}
    />,
  );

describe("How they play", () => {
  it("sets their figures beside ours, leaving out what was not told", () => {
    const html = render([
      entry({ ours: [figure("shift", 48), figure("length", 64, 6)] }),
    ]);
    expect(html).toContain('data-sides="2"');
    for (const word of ["1 min 5 s", "48 s", "32 ft", "47%", "6\u00a0min"])
      expect(html).toContain(word);
    expect(html).not.toContain("Side to side");
    // Ours of the gap and the faceoffs are not told.
    expect(html.match(/Not enough film/g)).toHaveLength(2);
  });

  it("has no column for us without figures of our own", () => {
    const html = render([entry()]);
    expect(html).toContain('data-sides="1"');
    expect(html).not.toContain("Blue Team");
    expect(html).toContain("From 14\u00a0min of film");
  });

  it.each([
    ["No scouting report yet", undefined],
    ["Not enough film", [entry({ theirs: theirs.slice(0, 2) })]],
    ["No film of their games", [entry({ state: "no_film" })]],
    ["Couldn&#x27;t tell the teams apart", [entry({ state: "sides" })]],
  ])("says %s and draws no table", (words, skating) => {
    const html = render(skating);
    expect(html).toContain(words);
    expect(html).not.toContain("<table");
  });

  it("says nothing where the report has only their habits", () => {
    const habits = data();
    habits.evidence?.scouts.push({ id: club } as never);
    expect(
      renderToStaticMarkup(
        <HowTheyPlay
          surface={{ data: habits, color: "#ffca46" } as Surface}
          id={club}
        />,
      ),
    ).toBe("");
  });

  it("is where the message and a link of this page end", () => {
    const entered = honeEntry({
      section: "scouting",
      detail: club,
    } as Parameters<typeof honeEntry>[0]);
    expect(entered).toMatchObject({ detail: `${keyOf(club)}.habits` });
    const report = data([entry()]);
    const page = reportLink(report, "scouting", `${keyOf(club)}.habits`);
    expect(page).toEqual({ name: "opponent", id: club, habits: true });
    expect(reviewLink(page)).toMatchObject({ detail: `${keyOf(club)}.habits` });
  });

  it("says nothing of missing film beside habits seen on film", () => {
    const report = data([entry({ state: "no_film" })]);
    Object.assign(report.evidence ?? {}, {
      scouts: [{ id: club, name: "Ice Hogs", findings: [] }],
    });
    expect(
      renderToStaticMarkup(
        <HowTheyPlay surface={{ data: report } as Surface} id={club} />,
      ),
    ).toBe("");
  });

  it("finds a report of film alone by the link Opponents makes", () => {
    const report = data([entry()]);
    const opened = reportLink(report, "scouting", keyOf(club));
    expect(opened).toEqual({ name: "opponent", id: club });
    expect(reviewLink(opened)).toMatchObject({ detail: keyOf(club) });
  });

  it("lists a report of film alone among the saved ones", () => {
    const desk = {
      data: data([entry()]),
      busy: false,
      openReport: vi.fn(),
      options: {},
    } as unknown as Desk;
    const html = renderToStaticMarkup(
      <SavedReports desk={desk} choose={vi.fn()} />,
    );
    expect(html).not.toContain("No scouting reports yet");
    expect(html).toContain("Ice Hogs");
    expect(html).toContain("Open scouting report");
  });

  it("does not list a club without figures among the saved ones", () => {
    const desk = {
      data: {
        ...data([entry({ state: "no_film" })]),
        next: { opponent: club, title: "Ice Hogs" },
      },
      busy: false,
      openReport: vi.fn(),
      options: {},
    } as unknown as Desk;
    expect(
      renderToStaticMarkup(<SavedReports desk={desk} choose={vi.fn()} />),
    ).toContain("No scouting reports yet");
  });
});
