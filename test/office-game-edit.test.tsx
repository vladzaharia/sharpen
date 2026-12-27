import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { closedReason, EditGame } from "../web/apps/office/game-forms";
import type { OpenGame } from "../web/apps/office/games-list";

const refused = vi.hoisted(() => ({ error: null as Error | null }));
vi.mock("../web/workspace", async (original) => ({
  ...(await original<object>()),
  useWorkspace: () => ({ guild: "g" }),
}));
vi.mock("../web/team/schedule", async (original) => ({
  ...(await original<object>()),
  useScheduleWrite: () => ({ isPending: false, error: refused.error }),
}));
vi.mock("../web/apps/office/parts/office-pane", () => ({
  OfficePane: (props: { children?: ReactNode; footer?: ReactNode }) =>
    createElement("div", null, props.children, props.footer),
}));

const data = {
  id: "g1",
  csrf: "c",
  kind: "game",
  source: "manual",
  status: "scheduled",
  local_date: "2030-01-01",
  local_time: "19:00",
  starts_at: 1893553200,
  ends_at: 1893558600,
  timeZone: "America/Los_Angeles",
  rink: "Rink",
  opponent: "Wolves",
  told: { players: 2, channel: false },
} as unknown as OpenGame;

const render = (game: OpenGame) =>
  renderToStaticMarkup(
    createElement(EditGame, {
      data: game,
      reread: async () => game,
      onClose: () => {},
    }),
  );

describe("a game's form while the game changes under it", () => {
  it.each([
    [{ status: "cancelled" }, "This game was cancelled."],
    [{ status: "postponed" }, "This game was postponed."],
    [{ status: "final" }, "The result is in."],
  ])(
    "stays with the reason, and found so on opening has nothing to save",
    (change, reason) => {
      const game = { ...data, ...change } as OpenGame;
      expect(closedReason(game)).toBe(reason);
      const html = render(game);
      expect(html).toContain('name="rink"');
      expect(html).not.toMatch(/<button[^>]*type="submit"/);
      expect(html).toContain(reason);
      expect(html).not.toContain("Nobody is told");
    },
  );

  it("gives the reason once when the refused save said it too", () => {
    refused.error = new Error("This game was cancelled.");
    const html = render({ ...data, status: "cancelled" } as OpenGame);
    refused.error = null;
    expect(html.split("This game was cancelled.")).toHaveLength(2);
  });

  it("saves while the game is still to be played", () => {
    expect(closedReason(data)).toBeUndefined();
    const html = render(data);
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Save/);
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>Save/);
  });
});
