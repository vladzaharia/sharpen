import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { previewDrill } from "../../../src/training/practice";
import { StageContext } from "../../shell/stage";
import { DrillNotes } from "./drill-page";
import type { Editor, Skate } from "./practice/session";
import { Runner } from "./runner";
import { RunnerDone } from "./runner-done";

vi.mock("./how.css?url", () => ({ default: "/how.css" }));
vi.mock("./library.css?url", () => ({ default: "/library.css" }));
vi.mock("./film/still.css?url", () => ({ default: "/still.css" }));
vi.mock("./film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./film/drills.css?url", () => ({ default: "/drills.css" }));
vi.mock("./film/reel.css?url", () => ({ default: "/reel.css" }));
vi.mock("./film/clip.css?url", () => ({ default: "/clip.css" }));
vi.mock("./replay/jersey-frames.css?url", () => ({
  default: "/jersey-frames.css",
}));
vi.mock("./film/ruler.css?url", () => ({ default: "/ruler.css" }));
vi.mock("./runner.css?url", () => ({ default: "/runner.css" }));
vi.mock("./runner-options.css?url", () => ({
  default: "/runner-options.css",
}));
vi.mock("./lesson/lesson.css?url", () => ({ default: "/lesson.css" }));

const roster = ["Ari", "Amselik", "Dunlop"].map((name) => ({ id: name, name }));
const editor: Editor = {
  state: {
    revision: 1,
    self: roster[0] ?? null,
    roster,
    priorities: [],
    favorites: [6],
    plan: null,
    shared: [],
    log: [],
  },
  staff: false,
  busy: false,
  send: async () => false,
};
const noop = () => {};

function skate(drills: number[], extra: Partial<Skate> = {}) {
  return renderToStaticMarkup(
    <Runner
      editor={editor}
      skate={{
        drills,
        goalie: false,
        people: 3,
        participants: roster.map((p) => p.id),
        ...extra,
      }}
      back={noop}
      logged={noop}
      gone="Session unavailable"
    />,
  );
}

/** What the Steps sheet of a running drill says. */
function notes(i: number) {
  const x = previewDrill(i, { count: 3, net: false });
  if (!x) throw new Error(`No drill ${i} for three skaters.`);
  return renderToStaticMarkup(<DrillNotes i={i} x={x} />);
}

describe("A running session", () => {
  it("identifies the current drill, its time and who does what", () => {
    const html = skate([31, 7], { goalie: true });
    expect(html).toContain("Drill 1 of 2");
    expect(html).toMatch(/role="timer"[^>]*aria-label="8 minutes"/);
    expect(html).toContain("End session");
    expect(html).toContain('aria-label="Sound and vibration"');
    expect(html).toMatch(
      /disabled=""[^>]*aria-label="Previous drill"|aria-label="Previous drill"[^>]*disabled=""/,
    );
    // Two drills and the water between them.
    expect(html.match(/data-water="true"/g)).toHaveLength(1);
    expect(html).toMatch(/Goalie/);
    expect(html).toContain("Switch roles");
    expect(html).toContain("Steps");
  });

  it("keeps long routes single file and separate stations parallel", () => {
    const lane = skate([16]);
    expect(notes(16)).toContain("One skater at a time.");
    expect(lane.match(/Wait outside</g)).toHaveLength(2);
    expect(lane).toContain("Switch roles");
    const parallel = skate([8]);
    expect(notes(8)).toContain("With one puck, take turns.");
    expect(parallel).not.toContain("Switch roles");
  });

  it("withholds controls and names for revoked or invalid sessions", () => {
    for (const html of [skate([31]), skate([8], { shareId: "revoked" })]) {
      expect(html).toContain("Session unavailable");
      expect(html).not.toMatch(/Ari|Pause|Done/);
    }
  });
});

describe("A logged session", () => {
  it("checks off the drills that were done and no others", () => {
    const stage = {
      setTop: noop,
      setLit: noop,
      setQuiet: noop,
      name: noop,
      arrive: noop,
    };
    const html = renderToStaticMarkup(
      <StageContext value={stage}>
        <RunnerDone
          skate={{ drills: [31, 7], goalie: true, people: 3, participants: [] }}
          finished={8}
          done={[0]}
          editor={editor}
          side={null}
          back={noop}
          again={noop}
          log={noop}
        />
      </StageContext>,
    );
    const title = (i: number) =>
      previewDrill(i, { count: 3, net: true })?.title ?? "";
    expect(html.split(title(31))).toHaveLength(2);
    expect(html).not.toContain(title(7));
  });
});
