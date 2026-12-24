import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  pageOf,
  ReportsPage,
  stepsBack,
} from "../web/apps/office/platform/inboxes";

const at = vi.hoisted(() => ({ search: "", pages: [] as unknown[] }));

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  useLocation: ({
    select,
  }: {
    select: (location: { searchStr: string }) => unknown;
  }) => select({ searchStr: at.search }),
  useRouter: () => ({ navigate: async () => {} }),
}));
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<object>()),
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => {
    at.pages.push(queryKey[2]);
    return { data: { csrf: "c", more: false, reports: [] } };
  },
}));
vi.mock("../web/platform-read", () => ({
  PrivateRead: ({
    query,
    children,
  }: {
    query: { data: unknown };
    children: (data: unknown) => ReactNode;
  }) => children(query.data),
}));
vi.mock("../web/shell/area", () => ({
  SideArea: () => null,
  SideLink: () => null,
  useSide: () => ({ name: "", rest: "" }),
}));
vi.mock("../web/apps/office/platform/parts", () => ({
  CopyRow: () => null,
  Refreshable: ({ children }: { children?: ReactNode }) => children,
  Screen: ({ children }: { children?: ReactNode }) => children,
}));

describe("a page of an inbox", () => {
  it("is a whole number from 1", () => {
    for (const [search, page] of [
      ["", 1],
      ["?page=3", 3],
      ["?page=abc", 1],
      ["?page=0", 1],
      ["?page=-2", 1],
      ["?page=1.5", 1],
    ] as const)
      expect(pageOf(search)).toBe(page);
    at.search = "?page=abc";
    renderToStaticMarkup(createElement(ReportsPage));
    expect(at.pages.at(-1)).toBe(1);
  });

  it("steps back from an empty later page without saying the inbox is empty", () => {
    expect(stepsBack(2, 0)).toBe(true);
    expect(stepsBack(1, 0)).toBe(false);
    expect(stepsBack(2, 3)).toBe(false);
    at.search = "?page=2";
    expect(renderToStaticMarkup(createElement(ReportsPage))).not.toContain(
      "No open reports.",
    );
    at.search = "";
    expect(renderToStaticMarkup(createElement(ReportsPage))).toContain(
      "No open reports.",
    );
  });
});
