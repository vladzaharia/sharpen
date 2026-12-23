import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Editor, Skate } from "./session";
import { TimedSkate } from "./skate";

vi.mock("./drill.css?url", () => ({ default: "/drill.css" }));
vi.mock("../lesson/lesson.css?url", () => ({ default: "/lesson.css" }));

const roster = ["Ari", "Lee", "Jo"].map((name) => ({ id: name, name }));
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
    <TimedSkate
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
    />,
  );
}

describe("On-ice timer", () => {
  it("identifies the current drill, its duration and the next setup", () => {
    const html = skate([31, 7], { goalie: true });
    expect(html).toContain("Drill 1 of 2");
    expect(html).toContain("8:00");
    expect(html).toContain('role="timer"');
    expect(html).toContain("<progress");
    expect(html).toContain("Next · Post to angle");
    expect(html).toContain("G · Goalie");
    expect(html).toContain("Switch roles");
    expect(html).toContain("Complete drill");
  });

  it("keeps long routes single file and separate stations parallel", () => {
    const lane = skate([16]);
    expect(lane).toContain("One skater at a time.");
    expect(lane.match(/Wait outside</g)).toHaveLength(2);
    expect(lane).toContain("Switch roles");
    const parallel = skate([8]);
    expect(parallel).toContain("With one puck, take turns.");
    expect(parallel).not.toContain("Switch roles");
  });

  it("withholds controls and names for revoked or invalid sessions", () => {
    for (const html of [skate([31]), skate([8], { shareId: "revoked" })]) {
      expect(html).toContain("Session unavailable");
      expect(html).not.toMatch(/Ari|Start timer|Complete drill/);
    }
  });
});
