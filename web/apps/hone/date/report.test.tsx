import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Finding } from "../../../../src/team/coaching/topics";
import type { Recap } from "../../../../src/team/coaching/view";
import { Report } from "./report";

vi.mock("./date.css?url", () => ({ default: "/date.css" }));

const finding = (key: Finding["key"], hits: number) =>
  ({ key, hits, seen: 4, unclear: 0, games: [] }) as Finding;
const review = {
  gameId: "g-1",
  personId: "p1",
  role: "skater",
  kind: "game",
  drill: 2,
  focus: "Look for an open outlet.",
  plan: {
    strength: "You held the line.",
    during: "Show your blade.",
    after: "Pause as the puck comes.",
    drill: "Skate through a gate.",
    measure: "6 of 8 passes.",
  },
} as unknown as Recap;
const learning = {
  cards: [{ id: "c1", source: "report", samples: [{ game: "g-1" }] }],
} as never;

const draw = (more: Partial<Parameters<typeof Report>[0]>) =>
  renderToStaticMarkup(
    <Report
      data={{ learning }}
      staff={false}
      findings={[]}
      busy={false}
      pick={() => {}}
      leave={() => {}}
      {...more}
    />,
  );

it("tells the whole film report and sorts the other habits of the date", () => {
  const page = draw({
    review,
    habit: "onTime",
    findings: [
      finding("onTime", 1),
      finding("retrieval", 4),
      finding("finish", 2),
    ],
  });
  const words = [
    "Film report",
    review.focus,
    review.plan.strength,
    "On the replay",
    review.plan.after,
    review.plan.during,
    "Next practice",
    review.plan.measure,
    "Practice this report",
    "Keep doing",
    "Next game",
  ];
  let last = -1;
  for (const word of words) {
    const at = page.indexOf(word as string, last + 1);
    expect(at, word).toBeGreaterThan(last);
    last = at;
  }
});

it("leaves out what does not exist", () => {
  expect(draw({})).toBe("");
  expect(draw({ habit: "onTime", findings: [finding("onTime", 1)] })).toBe("");
  const kept = draw({ findings: [finding("retrieval", 4)] });
  expect(kept).toContain("Keep doing");
  expect(kept).not.toContain("Next game");
  expect(kept).not.toContain("Film report");
});

it("offers the practice of a report only to the player it is about", () => {
  expect(draw({ review, staff: true })).not.toContain("Practice this report");
  expect(draw({ review: { ...review, gameId: "g-2" } as Recap })).not.toContain(
    "Practice this report",
  );
});

it("keeps the habits of goalies and skaters on the date of a team", () => {
  const findings = [finding("postSeal", 1), finding("retrieval", 4)];
  const one = draw({ habit: "postSeal", findings });
  const all = draw({ habit: "postSeal", findings, team: true });
  expect(one).toBe("");
  expect(all).toContain("<h2>Keep doing</h2>");
});
