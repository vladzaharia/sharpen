import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { leagueKey } from "../web/apps/office/league-changes";
import { TeamPane } from "../web/apps/office/team";
import { workspaceKey } from "../web/client";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.here/teams/t1"));
});

vi.mock("../web/office-roster.css?url", () => ({ default: "/roster.css" }));
vi.mock("../web/apps/office/team.css?url", () => ({ default: "/team.css" }));
vi.mock("../web/apps/office/states.css?url", () => ({
  default: "/states.css",
}));
vi.mock("../web/apps/hone/mark.css?url", () => ({ default: "/mark.css" }));
vi.mock("../web/apps/office/states.css?url", () => ({
  default: "/states.css",
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: () => null,
  useLocation: () => ({}),
  useNavigate: () => () => undefined,
  useRouter: () => ({}),
  useSearch: () => ({ part: "film" }),
}));
vi.mock("../web/workspace", async (original) => ({
  ...(await original<typeof import("../web/workspace")>()),
  useWorkspace: () => ({ guild: "g", manager: true, administrator: true }),
}));

vi.mock("../web/use-page-search", async (original) => ({
  ...(await original<typeof import("../web/use-page-search")>()),
  usePageDetail: () => ({}),
}));
// The pane lies in the frame's side area, which a static render has none of.
vi.mock("../web/apps/office/parts/office-pane", () => ({
  OfficePane: ({ children }: { children: ReactNode }) => children,
  PaneRows: () => null,
}));
vi.mock("../web/use-write", () => ({
  useWrite: () => ({ isPending: false, error: null }),
  useMutationPost: () => async () => undefined,
}));

/** An administrator's team page. Only an invited team has the Hone+ field. */
const page = (plus: { honePlusEnabled?: boolean }) => {
  const client = new QueryClient();
  // What the pane waits for besides the team itself.
  client.setQueryData([...workspaceKey("g"), "teams"], {
    teams: [{ id: "t1", name: "Ice Owls" }],
    links: [],
    channels: [],
    roles: [],
  });
  client.setQueryData([...workspaceKey("g"), "team-discipline", "t1"], {
    teamId: "t1",
    csrf: "c",
    manager: true,
    lengths: [],
    rows: [],
    people: [],
    games: [],
    suspensions: [],
    reviews: [],
    warnings: [],
    standing: {},
  });
  client.setQueryData(leagueKey("g"), { teams: [] });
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
      <TeamPane teamId="t1" onClose={() => undefined} />
    </QueryClientProvider>,
  );
};

it("links an invited team's administrator to the Hone+ guide, on or off", () => {
  for (const honePlusEnabled of [true, false]) {
    const out = page({ honePlusEnabled });
    expect(out).toMatch(/href="[^"]*\/hone\+#turn-it-on"/);
    expect(out).toContain("Hone+ guide");
  }
});

it("shows no Hone+ guide link without an invitation", () => {
  const out = page({});
  expect(out).toContain("Players");
  expect(out).not.toContain("Hone+");
});
