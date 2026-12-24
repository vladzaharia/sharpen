import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { useSuspended } from "../web/apps/office/suspended-data";
import { MENU_READ, useOfficeJobs } from "../web/apps/office/use-jobs";
import { useTeamOverview } from "../web/workspace";

vi.mock("../web/workspace", async (original) => ({
  ...(await original<object>()),
  useWorkspace: () => ({
    guild: "g",
    viewer: "v",
    administrator: true,
    manager: true,
    operator: true,
    scheduler: true,
    enabledModules: ["team", "sharpening", "stick-puck"],
  }),
}));

type Read = Parameters<typeof useOfficeJobs>[1];

function Reads({ read }: { read: Read }) {
  useOfficeJobs(true, read);
  useSuspended("g", true, read);
  useTeamOverview("g", true, read);
  return null;
}

/** How often each read of the menu and its page would ask again. */
function asked(read?: Read) {
  const client = new QueryClient();
  renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(Reads, { read }),
    ),
  );
  return client
    .getQueryCache()
    .getAll()
    .map((query) => {
      const { staleTime, refetchInterval } = query.options as {
        staleTime?: number;
        refetchInterval?: number | false;
      };
      return { staleTime, refetchInterval };
    });
}

describe("what the menu reads for its counts", () => {
  it("asks again only after five minutes and never on its own", () => {
    const reads = asked(MENU_READ);
    expect(reads).toHaveLength(9);
    for (const read of reads)
      expect(read).toEqual({ staleTime: 300_000, refetchInterval: false });
  });

  it("leaves the page that shows the syncs polling", () => {
    expect(asked().map((read) => read.refetchInterval)).toContain(60_000);
  });
});
