import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HoneData } from "../../../src/team/coaching/view";
import { GameFilm } from "./film";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
});
vi.mock("@tanstack/react-router", async (actual) => ({
  ...(await actual<typeof import("@tanstack/react-router")>()),
  useSearch: () => ({}),
  useNavigate: () => vi.fn(),
  useRouter: () => ({}),
  Link: ({ children }: { children?: unknown }) => (
    <a href="/x">{children as string}</a>
  ),
}));
vi.mock("../../use-page-search", () => ({ usePageChange: () => vi.fn() }));

vi.mock("../hone/film/plus.css?url", () => ({ default: "/x.css" }));
vi.mock("../hone/mark.css?url", () => ({ default: "/x.css" }));

describe("Game film", () => {
  it("names the list for both a scouted game and video notes", () => {
    const hone = {
      next: { id: "g", opponent: "them" },
      evidence: {
        skating: [
          {
            id: "them",
            state: "figures",
            name: "Ice Hogs",
            game: { at: 1797800400, vs: "Bears" },
            theirs: [],
          },
        ],
      },
    } as unknown as HoneData;
    const html = renderToStaticMarkup(
      <GameFilm
        props={
          {
            game: {
              id: "g",
              teamId: "t",
              kind: "game",
              status: "scheduled",
              startsAt: 1900000000,
              endsAt: 1900003600,
              timeZone: "America/Los_Angeles",
              slots: [],
              people: [],
            },
            time: { nowMs: 1800000000000 },
          } as never
        }
        film={{ reviews: [], scout: [] } as never}
        hone={hone}
      />,
    );
    expect(html).toContain('aria-label="From film"');
  });
});
