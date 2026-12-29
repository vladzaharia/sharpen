import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { studyCards } from "../../../../src/team/coaching/learning-options";
import type {
  LearningJump,
  Opportunity,
} from "../../../../src/team/coaching/learning-types";
import { scrimmageResources } from "../../../../src/team/coaching/scrimmage-resources";
import {
  type Scrimmage,
  scrimmageKey,
} from "../../../../src/team/coaching/scrimmage-types";
import { Resources } from "./resources";

const session: Scrimmage = {
  date: "2030-01-06",
  startsAt: 1000,
  endsAt: 1060,
  opponent: "Visitors",
  rink: "Rink",
  goals: [],
  offensive: 0,
  study: { plays: 1, highlights: 3 },
  myNumber: 0,
  skaters: [
    {
      number: 0,
      role: "skater",
      url: "",
      seconds: 10,
      shifts: 1,
      longest: 10,
      goalsFor: 0,
      goalsAgainst: 0,
      partners: [],
      shiftStarts: [10],
      shiftSeconds: [10],
    },
  ],
};

const source = scrimmageKey(session.date);
function examples(staff = false) {
  return studyCards(
    {
      source,
      game: source,
      title: "Scrimmage",
      session,
      startsAt: session.startsAt,
      edition: 1,
      plays: [
        {
          index: 0,
          step: 1,
          start: 0,
          end: 9,
          at: 4.25,
          title: "Offer two passes off the wall",
          cue: "Show your blade.",
          rep: "Find the low outlet.",
          drill: 1,
          count: 2,
        },
      ],
      highlights: [{ kind: "pass", before: 9, at: 10, after: 11 }],
    },
    staff,
  );
}

function markup(
  cards: Opportunity[],
  number = "",
  resource?: string,
  study = session.study,
  staff = false,
) {
  return renderToStaticMarkup(
    <Resources
      staff={staff}
      session={{ ...session, study }}
      number={number}
      busy={false}
      guide={{ cards }}
      resource={resource}
      onChoose={vi.fn()}
      open={vi.fn()}
    />,
  );
}

describe("Team film in the scrimmage report", () => {
  it("opens on the confirmed shift but keeps the full recording and picker counts separate", () => {
    const cards = examples();
    const html = markup(cards);
    expect(html).toContain("Replay, 1 teaching play, 3 highlights");
    expect(html).toContain("Lesson 2 of 2");
    expect(html).toContain("During your shift 1");
    expect(html).toContain("Completed pass");
    expect(html).toContain("OnIce, ");
    expect(html).toContain("TrainAway, ");
    expect(html).not.toMatch(/<video|<iframe|https?:\/\/youtu/);
    expect(markup(cards, "0")).toContain("During your shift 1");
    expect(markup(cards, "7")).not.toContain("During your shift");
    expect(markup(examples(true), "0")).not.toContain("During your shift");
    const rally = markup(examples(true), "0", undefined, session.study, true);
    expect(rally).toContain("OnIce, ");
    expect(rally).not.toMatch(/During your shift|TrainAway/);
  });

  it("restores the authored play and wraps its whole title outside the menu", () => {
    const cards = examples();
    const id = cards.find((c) => c.source === "play")?.id;
    expect(id).toBeTruthy();
    const html = markup(cards, "0", id);
    expect(html).toContain("Lesson 1 of 2");
    expect(html).toContain("<h3>Offer two passes off the wall</h3>");
    expect(html).toContain("Show your blade.");
    expect(html).toContain("OnIce, Low outlet");
    expect(html).not.toContain("During your shift");
  });

  it("does not silently switch a stale selection to a different example or lose counts for an older date", () => {
    const changed = markup(examples(), "", "previous-edition");
    expect(changed).toContain("not found");
    expect(changed).toContain("First lesson");
    expect(changed).toContain("Choose an example");
    expect(changed).not.toMatch(
      /Practice from film|Related training|During your shift/,
    );
    expect(markup([])).toContain("1 teaching play, 3 highlights");
    expect(markup([], "", undefined, { plays: 0, highlights: 0 })).toBe("");
  });

  it("keeps a team example bound to the correct recording, role and exact marker", () => {
    const cards = examples();
    const play = cards.find((c) => c.source === "play");
    const highlight = cards.find((c) => c.source === "highlight");
    if (!play || !highlight) throw Error("Missing lesson");
    const sample = play.samples[0],
      event = highlight.samples[0];
    if (sample?.jump?.kind !== "replay" || event?.jump?.kind !== "replay")
      throw Error("Missing jump");
    const jump = sample.jump;
    const other = (
      change: Partial<Extract<LearningJump, { kind: "replay" }>>,
    ): Opportunity => ({
      ...play,
      samples: [{ ...sample, jump: { ...jump, ...change } }],
    });
    const unrelated: Opportunity[] = [
      { ...play, role: "goalie" },
      { ...play, source: "personal" },
      { ...play, samples: [sample, sample] },
      { ...play, samples: [{ ...sample, session: "practice" }] },
      { ...play, samples: [{ ...sample, startsAt: session.startsAt + 1 }] },
      { ...play, samples: [{ ...sample, game: "other" }] },
      other({ id: "other" }),
      other({ play: -1 }),
      other({ step: 0.5 }),
      other({ start: NaN }),
      other({ start: 5 }),
      other({ at: 60 }),
      other({ highlight: "pass" }),
      { ...highlight, kind: "goal" },
      {
        ...highlight,
        samples: [{ ...event, jump: { ...event.jump, step: 0 } }],
      },
    ];
    for (const card of unrelated)
      expect(scrimmageResources(session, { cards: [card] })).toEqual([]);
    const rows = scrimmageResources(
      { ...session, myNumber: undefined },
      { cards },
    );
    expect(rows).toHaveLength(2);
    expect(rows.some((r) => r.shift !== undefined)).toBe(false);
  });
});
