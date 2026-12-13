import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GameAnnouncement } from "../../src/team/announcements";
import { applyDismissals, unreadAnnouncements } from "./announcement-notices";
import { GameAnnouncements } from "./game-announcements";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example" });
});

vi.mock("./game-announcements.css?url", () => ({
  default: "/game-announcements.css",
}));

const now = Date.UTC(2026, 11, 14, 4, 35) / 1000;
const context = { gameId: "current", timeZone: "America/Los_Angeles", now };
const latest: GameAnnouncement = {
  id: "entry",
  audience: "team",
  gameId: context.gameId,
  text: "Use the west entrance.\n<Lobby closed>",
  by: "Sam Ortiz",
  createdAt: now - 86400,
  updatedAt: now,
  version: 2,
};
const older = {
  ...latest,
  id: "air",
  text: "Wear white",
  by: null,
  updatedAt: now - 86400,
};

describe("game announcements in Stride and Rally", () => {
  it("hides missing, foreign-game and non-team content without a publishing action", () => {
    expect(renderToStaticMarkup(<GameAnnouncements {...context} />)).toBe("");
    const announcements = [
      { ...latest, gameId: "other" },
      { ...older, audience: "private" } as unknown as GameAnnouncement,
    ];
    expect(
      renderToStaticMarkup(
        <GameAnnouncements {...context} announcements={announcements} />,
      ),
    ).toBe("");
    const html = renderToStaticMarkup(
      <GameAnnouncements
        {...context}
        announcements={announcements}
        add={<button type="button">Add</button>}
      />,
    );
    expect(html).toContain("Add");
    expect(html).not.toMatch(/Sam|entrance|white/);
  });
  it("dismisses only the acknowledged version while keeping the list intact", () => {
    const notes = [latest, { ...older, updatedAt: latest.updatedAt }];
    const receipt = { id: latest.id, version: latest.version };
    expect(unreadAnnouncements(notes, [receipt])).toEqual([notes[1]]);
    const updated = applyDismissals(notes, [receipt, receipt]);
    expect(unreadAnnouncements(updated ?? [], [])).toEqual([notes[1]]);
    expect(unreadAnnouncements(notes, [])).toEqual(notes);
    const html = renderToStaticMarkup(
      <GameAnnouncements {...context} announcements={updated} />,
    );
    expect(html).toContain("entrance");
    expect(html).toContain("Wear white");
  });

  it("keeps a same-second edit and another announcement ahead of older receipts", () => {
    const edited = {
      ...latest,
      version: latest.version + 1,
      text: "Use the front door.",
    };
    const notes = [edited, { ...older, updatedAt: edited.updatedAt }];
    const receipts = [{ id: latest.id, version: latest.version }];
    expect(unreadAnnouncements(notes, receipts)).toEqual(notes);
    expect(applyDismissals(notes, receipts)).toEqual(notes);
    expect(applyDismissals(undefined, receipts)).toBeUndefined();
    expect(applyDismissals(notes, [])).toBe(notes);
  });

  it("retains the server's order, text, latest writer and update time in the team's zone", () => {
    const html = renderToStaticMarkup(
      <GameAnnouncements {...context} announcements={[latest, older]} />,
    );
    expect(html).toContain("entrance.\n&lt;Lobby closed&gt;");
    expect(html.indexOf("entrance")).toBeLessThan(html.indexOf("Wear white"));
    expect(html.match(/Sam Ortiz/g)).toHaveLength(1);
    expect(html).toContain("2026-12-14T04:35:00.000Z");
    expect(html.replaceAll("\u00a0", " ")).toContain("8:35 PM PT");
    expect(html).toContain("Sat Dec 12");
    expect(html).not.toContain("button");
  });
  it("uses the first change in a tie and links to the rest only when needed", () => {
    const render = (announcements: GameAnnouncement[]) =>
      renderToStaticMarkup(
        <GameAnnouncements
          {...context}
          announcements={announcements}
          more="All announcements"
        />,
      );
    expect(render([latest])).not.toContain("All announcements");
    const html = render([latest, { ...older, updatedAt: now }]);
    expect(html).toContain("All announcements");
    expect(html).toContain("entrance");
    expect(html).not.toContain("Wear white");
  });
});
