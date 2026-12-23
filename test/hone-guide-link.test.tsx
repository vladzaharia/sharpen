import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { workspaceKey } from "../web/client";
import { TeamPage } from "../web/team/team";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.here/teams/t1"));
});

vi.mock("../web/office-roster.css?url", () => ({ default: "/roster.css" }));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: () => null,
  useLocation: () => ({}),
  useNavigate: () => () => undefined,
  useParams: () => ({ teamId: "t1" }),
  useSearch: () => ({}),
}));
vi.mock("../web/workspace", async (original) => ({
  ...(await original<typeof import("../web/workspace")>()),
  useWorkspace: () => ({ guild: "g", manager: true, administrator: true }),
}));

vi.mock("../web/use-page-search", async (original) => ({
  ...(await original<typeof import("../web/use-page-search")>()),
  usePageDetail: () => ({}),
}));
vi.mock("../web/use-write", () => ({
  useWrite: () => ({ isPending: false, error: null }),
}));

/** An administrator's team page. Only an invited team has the Hone+ field. */
const page = (plus: { honePlusEnabled?: boolean }) => {
  const client = new QueryClient();
  client.setQueryData([...workspaceKey("g"), "team", "t1"], {
    guildId: "g",
    csrf: "c",
    team: { id: "t1", name: "Ice Owls", archived: false },
    members: [],
    history: [],
    messages: null,
    manager: true,
    administrator: true,
    method: "smart",
    lineupEnabled: true,
    matchPositions: true,
    honeEnabled: true,
    serverHoneEnabled: true,
    ...plus,
  });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <TeamPage />
    </QueryClientProvider>,
  );
};

it("links an invited team's administrator to the Hone+ guide, on or off", () => {
  for (const honePlusEnabled of [true, false]) {
    const out = page({ honePlusEnabled });
    expect(out).toMatch(/href="[^"]*\/hone\+\/manager"/);
    expect(out).toContain("Hone+ guide");
  }
});

it("shows no Hone+ guide link without an invitation", () => {
  const out = page({});
  expect(out).toContain("Allow Hone");
  expect(out).not.toContain("Hone+");
});
