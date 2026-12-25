import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SuspensionsPage } from "../web/apps/office/suspensions";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  useNavigate: () => () => {},
  useSearch: () => ({}),
}));
vi.mock("../web/use-page-search", () => ({
  usePageDetail: () => ({ value: undefined }),
}));
vi.mock("../web/workspace", async (original) => ({
  ...(await original<object>()),
  useWorkspace: () => ({ guild: "g", manager: false }),
  useTeamOverview: () => ({ data: undefined }),
}));
vi.mock("../web/apps/office/suspended-data", () => ({
  useSuspensions: () => ({ data: undefined, isError: false }),
}));
vi.mock("../web/shell/place", () => ({
  Place: ({ children }: { children?: ReactNode }) =>
    createElement("div", null, children),
}));
vi.mock("../web/shell/styles", () => ({ Styles: () => null }));
vi.mock("../web/office-roster", () => ({ RosterStyles: () => null }));
vi.mock("../web/apps/office/parts/person-cells", () => ({
  NameCell: () => null,
  TeamCell: () => null,
  orNone: () => null,
  PersonCellStyles: () => null,
}));

describe("the Suspensions page", () => {
  it("says who it is for instead of waiting", () => {
    const said = renderToStaticMarkup(createElement(SuspensionsPage))
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ");
    expect(said).toContain("Managers only");
  });
});
