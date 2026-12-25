import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  pageOf,
  ReportsPage,
  readPages,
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
vi.mock("../web/apps/office/states", () => ({
  EmptyPage: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("../web/apps/office/platform/parts", () => ({
  CopyRow: () => null,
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

  it("loads its pages as one list and stops where there is no more", async () => {
    const asked: number[] = [];
    const all = await readPages("reports", 5, async (page) => {
      asked.push(page);
      return {
        csrf: "c",
        more: page < 2,
        reports: page === 1 ? [{ id: "a" }, { id: "b" }] : [{ id: "b" }],
      };
    });
    expect(asked).toEqual([1, 2]);
    expect(all.reports).toEqual([{ id: "a" }, { id: "b" }]);
    expect(all.more).toBe(false);
    expect(renderToStaticMarkup(createElement(ReportsPage))).toContain(
      "No complaints",
    );
  });
});
