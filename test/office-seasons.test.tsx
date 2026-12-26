import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LeagueRead } from "../web/apps/office/league-sync";
import { SeasonPage } from "../web/apps/office/season";
import { SeasonList } from "../web/apps/office/season-list";
import { ApiError } from "../web/client";

const stubOrigin = vi.hoisted(() => {
  const install = () => {
    vi.stubGlobal("location", { origin: "https://sharpen.example" });
  };
  install();
  return install;
});
const read = vi.hoisted(() => ({ query: {} as object }));

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  Link: ({ children }: { children?: ReactNode }) =>
    createElement("a", null, children),
  useNavigate: () => () => {},
  useParams: () => ({ seasonId: "s1" }),
  useSearch: () => ({}),
}));
vi.mock("../web/workspace", async (original) => ({
  ...(await original<object>()),
  scopedSearch: () => ({}),
  useWorkspace: () => ({
    guild: "g",
    administrator: false,
    manager: true,
    enabledModules: ["team"],
  }),
}));
vi.mock("../web/apps/office/season-lanes", async (original) => ({
  ...(await original<object>()),
  useSeason: () => read.query,
}));
vi.mock("../web/shell/place", async (original) => ({
  ...(await original<object>()),
  Place: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("../web/shell/back", async (original) => ({
  ...(await original<object>()),
  PageBack: () => null,
}));

// A test has no stylesheet addresses to link.
vi.mock("../web/shell/styles", () => ({ Styles: () => null }));

beforeEach(stubOrigin);

const at = Date.UTC(2030, 0, 1) / 1000;

describe("the seasons list", () => {
  it("tells two sources' seasons with one id apart by their keys", () => {
    const html = renderToStaticMarkup(
      createElement(SeasonList, {
        data: {
          seasons: [
            {
              id: "1",
              key: "one:1",
              source: "",
              name: "Fall 2029",
              status: "running",
              first: at,
              last: at,
            },
          ],
          newSeason: { id: "1", key: "two:1", name: "Winter 2030" },
          connection: { admin: false },
          now: at,
          timeZone: "America/Los_Angeles",
        } as unknown as LeagueRead,
      }),
    );
    expect(html).toContain("Fall 2029");
    expect(html).toContain("Winter 2030");
    expect(html.match(/Set up season/g)).toHaveLength(1);
  });
});

describe("a season page read again", () => {
  // Another server's copy, so the page answers from what it holds without drawing a season.
  const page = (status: number) => {
    read.query = {
      isPending: false,
      isError: true,
      error: new ApiError("No answer.", status),
      data: { guildId: "other" },
      refetch: () => {},
    };
    return renderToStaticMarkup(createElement(SeasonPage))
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ");
  };

  it("keeps what it read through a failure, and not through a refusal", () => {
    expect(page(500)).toContain("Season not found");
    expect(page(403)).toContain("No answer");
    expect(page(403)).not.toContain("Season not found");
  });
});
