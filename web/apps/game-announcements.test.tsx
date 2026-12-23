import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GameAnnouncement } from "../../src/team/announcements";
import { applyDismissals, unreadAnnouncements } from "./announcement-notices";
import { AnnouncementNotice, AnnouncementText } from "./game-announcements";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example" });
});

const now = Date.UTC(2026, 11, 14, 4, 35) / 1000;
const clock = { timeZone: "America/Los_Angeles", now };
const reader = { guild: "g1", team: "t1", viewer: "me" };
const latest: GameAnnouncement = {
  id: "entry",
  audience: "team",
  gameId: "current",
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
  it("says nothing before the page is there to say it on", () => {
    const html = renderToStaticMarkup(
      <AnnouncementNotice
        {...clock}
        gameId="current"
        reader={reader as never}
        announcements={[latest, { ...older, gameId: "other" }]}
      />,
    );
    expect(html).not.toMatch(/Sam|entrance|white|button/);
  });
  it("dismisses only the acknowledged version while keeping the list intact", () => {
    const notes = [latest, { ...older, updatedAt: latest.updatedAt }];
    const receipt = { id: latest.id, version: latest.version };
    expect(unreadAnnouncements(notes, [receipt])).toEqual([notes[1]]);
    const updated = applyDismissals(notes, [receipt, receipt]);
    expect(unreadAnnouncements(updated ?? [], [])).toEqual([notes[1]]);
    expect(unreadAnnouncements(notes, [])).toEqual(notes);
    expect(updated?.map(({ text }) => text)).toEqual([latest.text, older.text]);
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

  it("keeps the text, its latest writer and its time in the team's zone", () => {
    const [first, second] = [latest, older].map((announcement) =>
      renderToStaticMarkup(
        <AnnouncementText {...clock} announcement={announcement} />,
      ),
    );
    expect(first).toContain("entrance.\n&lt;Lobby closed&gt;");
    expect(first).toContain("Sam Ortiz");
    expect(first).toContain("2026-12-14T04:35:00.000Z");
    expect(first?.replaceAll("\u00a0", " ")).toContain("8:35 PM PT");
    expect(second).toContain("Sat Dec 12");
    expect(second).not.toMatch(/Sam|button/);
  });
});
