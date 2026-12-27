import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MessagesPage } from "../web/apps/office/messages";
import { workspaceKey } from "../web/client";
import { FrameContext } from "../web/shell/frame";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.here/messages"));
});

vi.mock("../web/shell/place", () => ({
  Place: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../web/shell/styles", () => ({ Styles: () => null }));
vi.mock("../web/workspace", () => ({
  useWorkspace: () => ({ guild: "g" }),
  scopedSearch: () => ({}),
}));
vi.mock("../web/use-write", () => ({
  useWrite: () => ({ mutateAsync: async () => undefined }),
}));

describe("messages page", () => {
  it("keeps the teams and shows rows while a team's messages load", () => {
    const client = new QueryClient();
    client.setQueryData([...workspaceKey("g"), "teams"], {
      teams: [{ id: "owls", name: "Ice Owls" }],
    });
    const data = {
      csrf: "c",
      access: { manager: true },
      messageDefaults: {},
    } as unknown as Parameters<typeof MessagesPage>[0]["data"];
    const out = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <FrameContext value={{ pane: null } as never}>
          <MessagesPage data={data} />
        </FrameContext>
      </QueryClientProvider>,
    );
    expect(out).toContain("Ice Owls");
    expect(out).toContain('aria-busy="true"');
    expect(out).not.toContain("office-messages__all");
  });
});
