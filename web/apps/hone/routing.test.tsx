import { StrictMode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PracticeState } from "../../../src/team/coaching/practice-api";
import { drills, groupFit, groupLabel } from "../../../src/training/practice";
import { drillDestination } from "./bookmark";
import { honeEntry, honeHistory } from "./data";
import { Practice } from "./practice";
import type { Desk } from "./video/api";
import { Fixtures } from "./video/fixtures";

const linked = vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
  return vi.fn();
});
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useSearch: () => ({ team: "other", section: "video", game: "stale" }),
  Link: (props: object) => {
    linked(props);
    return null;
  },
}));
vi.mock("./practice/practice.css?url", () => ({ default: "/practice.css" }));
vi.mock("./practice/drill.css?url", () => ({ default: "/drill.css" }));
vi.mock("./lesson/lesson.css?url", () => ({ default: "/lesson.css" }));

describe("Hone navigation", () => {
  it("sends only catalog positions and valid groups through sign-in", () => {
    expect(drillDestination("#catch-release/2s")).toBe(
      "/apps/player/hone?section=6&detail=2s",
    );
    expect(drillDestination("catch-release")).toBe(
      "/apps/player/hone?section=6",
    );
    for (const bad of [
      "#catch-release/1g",
      "#unknown/1s",
      "catch-release/2s?team=other",
      "catch-release/2s&section=video",
      "#https://example.org",
      "#catch-release%2F1s",
      "",
    ]) {
      expect(drillDestination(bad)).toBe("/apps/player/hone?section=library");
    }
  });

  it("opens the same setup before and after signing in across the whole library", () => {
    for (const [page, drill] of drills.entries()) {
      for (const goalie of [false, true]) {
        for (const count of [1, 2, 3]) {
          const detail = `${count}${goalie ? "g" : "s"}`;
          const hash = `${drill.id}/${detail}`;
          const choice = groupFit(drill, page, count, goalie)
            ? { page, detail }
            : { page: "library" };
          const next = new URL(drillDestination(hash), "https://app.example");
          expect(honeEntry({ section: "library" }, hash), hash).toEqual(choice);
          expect(
            honeEntry(Object.fromEntries(next.searchParams)),
            hash,
          ).toEqual(choice);
        }
      }
    }
  });

  it("opens a bookmarked setup in the library only", () => {
    const entry = { section: "library" };
    expect(honeEntry(entry, "catch-release/1s")).toEqual({
      page: 6,
      detail: "1s",
    });
    expect(honeEntry(entry, "#catch-release/2s")).toEqual({
      page: 6,
      detail: "2s",
    });
    for (const hash of [
      "",
      "unknown-drill/1s",
      "catch-release/7s",
      "catch-release?team=a",
    ]) {
      expect(honeEntry(entry, hash)).toEqual({ page: "library" });
    }
    expect(honeEntry({ section: "plan" }, "catch-release/2s")).toEqual({
      page: "plan",
    });
  });
  it("opens the selected game's information for imports even without paid video", () => {
    const desk = {
      guild: "server",
      data: { team: "team" },
      busy: false,
      options: {
        billed: false,
        games: [
          {
            id: "selected",
            opponent: "Club",
            kind: "game",
            rink: "",
            startsAt: 0,
            endsAt: 3600,
          },
        ],
      },
    } as Desk;
    renderToStaticMarkup(<Fixtures desk={desk} />);
    expect(linked).toHaveBeenCalledWith(
      expect.objectContaining({
        children: "Import reports",
        to: "/apps/gameday/$gameId",
        params: { gameId: "selected" },
        search: { guild: "server", team: "team", tab: "game" },
      }),
    );
  });

  it("keeps the reviewed date when a drill opens from a past game", () => {
    const visits = honeHistory([], { page: "review", game: "last" });
    const lesson = honeHistory(visits, { page: 1, detail: "3s" });
    expect(honeHistory(lesson, "back")).toEqual([
      { page: "review", game: "last" },
    ]);
    expect(honeHistory(visits, "hub")).toEqual([]);
  });
  it("keeps an explicit coaching setup for the selected drill only", () => {
    const start = honeEntry({ section: "prep" });
    const current = honeHistory([start], { page: 7, detail: "3g" });
    expect(current.at(-1)).toEqual({ page: 7, detail: "3g" });
    const previous = honeHistory(current, "back");
    expect(previous).toEqual([start]);
    expect(honeHistory(previous, 7).at(-1)).toEqual({ page: 7 });
  });

  it("keeps the deep link on return from a drill and discards its filters at the hub", () => {
    const review = honeEntry({
      section: "players",
      player: "one",
      game: "last",
    });
    const stack = [review];
    const drill = honeHistory(stack, 0);
    expect(honeHistory(stack, 0)).toEqual(drill);
    expect(drill.at(-1)).toEqual({ page: 0 });
    const back = honeHistory(drill, "back");
    expect(honeHistory(drill, "back")).toEqual(back);
    expect(back).toEqual([{ page: "players", player: "one", game: "last" }]);
    const hub = honeHistory(back, "back");
    for (const page of ["scouting", "players", "team", "review"] as const)
      expect(honeHistory(hub, page)).toEqual([{ page }]);
    expect(stack).toEqual([review]);
    expect(drill).toHaveLength(2);
  });

  it("keeps only the selected meeting and forgets a lesson's setup after Back", () => {
    const meeting = honeEntry({
      section: "scouting",
      game: "meeting",
      player: "other",
      detail: "3g",
    });
    expect(meeting).toEqual({ page: "scouting", game: "meeting" });
    expect(honeHistory(honeHistory([meeting], "back"), "scouting")).toEqual([
      { page: "scouting" },
    ]);
    const drill = honeEntry({ section: "0", detail: "2s", game: "last" });
    expect(drill).toEqual({ page: 0, detail: "2s" });
    expect(honeHistory(honeHistory([drill], "back"), 0)).toEqual([{ page: 0 }]);
    expect(honeEntry({ section: "7.1s", game: "last" })).toEqual({
      page: "hub",
    });
  });
});

const state: PracticeState = {
  revision: 0,
  roster: [],
  self: null,
  priorities: [],
  favorites: [],
  plan: {
    people: 1,
    goalie: false,
    minutes: 20,
    basics: false,
    small: false,
    participants: [],
    drills: [6],
  },
  shared: [],
  log: [],
};

function lesson(section: string, detail?: string) {
  const entry = honeEntry({ section, detail });
  if (typeof entry.page !== "number") throw new Error("Expected a drill");
  return renderToStaticMarkup(
    <StrictMode>
      <Practice
        staff={false}
        start={entry.page}
        detail={entry.detail}
        state={state}
        busy={false}
        onBack={() => {}}
        send={async () => false}
      />
    </StrictMode>,
  );
}

describe("Animated lesson links", () => {
  it("selects the exact skater or goalie group over a conflicting saved plan", () => {
    for (const count of [1, 2, 3])
      for (const goalie of [false, true]) {
        const group = `${count}${goalie ? "g" : "s"}`;
        expect(lesson("7", group)).toContain(`>${groupLabel(count, goalie)}<`);
      }
    expect(lesson("6", "2s")).toContain("t=172s");
    expect(lesson("6")).toContain("t=54s");
  });

  it("refuses invalid groups instead of quietly switching to the saved plan", () => {
    for (const detail of ["", "0s", "4g", "2", "2G", "1g", "2s.1g", "02s"])
      expect(lesson("6", detail)).toContain("Drill unavailable");
    expect(lesson("999", "1s")).toContain("Drill unavailable");
  });
});
