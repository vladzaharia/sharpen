import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PlatformRatings } from "../src/platform-ratings";

vi.hoisted(() => {
  vi.stubGlobal("location", {
    origin: "https://sharpen.example",
    hostname: "sharpen.example",
    href: "https://sharpen.example/",
    pathname: "/",
    search: "",
  });
});
// The failure and empty forms are the pages' own; only their words are read here.
vi.mock("../web/apps/office/states", () => ({
  FailedRead: ({ what }: { what: string }) => <p>Couldn’t load {what}</p>,
  EmptyPage: ({ children }: { children: string }) => <p>{children}</p>,
  LoadingRows: () => null,
}));

import { Ratings } from "../web/apps/office/platform/ratings";

const read = (over: Partial<PlatformRatings> = {}): PlatformRatings => ({
  counts: [],
  ideas: [],
  comments: [],
  topics: [],
  unreadSince: null,
  next: null,
  missed: false,
  ...over,
});
const words = (page: PlatformRatings, more?: () => void) =>
  renderToStaticMarkup(
    <Ratings pages={[page]} today="2026-12-28" again={() => {}} more={more} />,
  )
    .replace(/<[^>]+>/g, "|")
    .replaceAll("\u00a0", " ")
    .split("|")
    .filter(Boolean);
const count = (up: number, down: number, since: string | null = "2026-12-27") =>
  ({ kind: "step", since, up, down, reasons: {} }) as const;

describe("the operator's page of ratings", () => {
  it("states that there are none", () => {
    expect(words(read())).toEqual(["No ratings yet"]);
  });

  it("shows a share only from 20 ratings on", () => {
    expect(
      words(
        read({
          counts: [
            { ...count(15, 5), reasons: { notMe: 2, wrongTeam: 1 } },
            count(18, 1, "2026-12-20"),
            count(1, 0, null),
          ],
        }),
      ),
    ).toEqual([
      "Next steps",
      "Since Dec 27",
      "15 up, 5 down, Not me 2, Wrong team 1",
      "75% up",
      "Since Dec 20",
      "18 up, 1 down",
      "Earlier version",
      "1 up, 0 down",
    ]);
  });

  it("says who by role, on what and when, and offers older comments", () => {
    expect(
      words(
        read({
          comments: [
            {
              kind: "play",
              role: "coach",
              verdict: "down",
              reason: "didntHappen",
              words: "Never skated that",
              day: "2026-12-27",
              topic: null,
              contradicts: false,
              since: "2026-12-20",
              nth: 2,
            },
          ],
        }),
        () => {},
      ),
    ).toEqual([
      "Comments",
      "Never skated that",
      "Didn’t happen, play, administrator, since Dec 20, version 2",
      "Dec 27",
      "Load more",
    ]);
  });

  it("names a comment's version only where it is not the newest", () => {
    const comment = {
      kind: "step",
      role: "player",
      verdict: "up",
      reason: null,
      words: "Good call",
      day: "2026-12-27",
      topic: null,
      contradicts: false,
    } as const;
    const said = words(
      read({
        counts: [count(3, 0), count(18, 1, "2026-12-20")],
        comments: [
          { ...comment, since: "2026-12-27" },
          { ...comment, since: "2026-12-20" },
          { ...comment, verdict: "down", since: null },
        ],
      }),
    );
    expect(said.filter((line) => line.includes("player"))).toEqual([
      "Thumbs up, next step, player",
      "Thumbs up, next step, player, since Dec 20",
      "Thumbs down, next step, player, earlier version",
    ]);
  });

  it("counts the topics of all comments, not only those loaded, and states the idea note once", () => {
    const comment = {
      kind: "play",
      role: "player",
      verdict: "down",
      reason: null,
      words: "Not me",
      day: "2026-12-27",
      topic: "wrong_person",
      contradicts: false,
      since: null,
    } as const;
    const idea = {
      change: "Read numbers",
      why: "Wrong sweater",
      verdict: "help",
      comments: ["That was 17"],
    } as const;
    const said = words(
      read({
        comments: [comment, { ...comment, topic: null }],
        topics: [
          { topic: null, count: 4 },
          { topic: "unclear", count: 3 },
          { topic: "wrong_person", count: 9 },
        ],
        ideas: [idea, idea].map((one) => ({
          ...one,
          comments: [...one.comments],
        })),
      }),
      () => {},
    );
    const chips = said.map((line) => line.trim()).filter(Boolean);
    expect(chips.slice(chips.indexOf("All"), chips.indexOf("All") + 8)).toEqual(
      ["All", "16", "Wrong player", "9", "Unclear", "3", "Not read", "4"],
    );
    expect(said).toContain("14 not shown");
    expect(said.filter((line) => line.startsWith("A model"))).toHaveLength(1);
    // An idea's comments stand only once its row is opened.
    expect(said).not.toContain("That was 17");
  });

  it("says since which day no comment was read, and nothing otherwise", () => {
    const page = read({
      comments: [
        {
          kind: "play",
          role: "player",
          verdict: "down",
          reason: null,
          words: "Not me",
          day: "2026-12-27",
          topic: null,
          contradicts: false,
          since: null,
        },
      ],
      topics: [{ topic: null, count: 1 }],
    });
    expect(words({ ...page, unreadSince: "2026-12-24" })).toContain(
      "Not read since Dec 24",
    );
    expect(words(page).join()).not.toContain("Not read since");
  });

  it("keeps the comments when the sums did not come, and says what is missing", () => {
    const said = words(read({ counts: null, missed: true }));
    expect(said).toContain("Couldn’t load ratings");
    expect(said).toContain("Couldn’t load comments");
    expect(words(read({ counts: null }))).toEqual(["Couldn’t load ratings"]);
  });
});
