import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { workspaceKey } from "../../client";
import { useCreditTeams } from "./credits";

vi.mock("./cost-sheet.css?url", () => ({ default: "/cost-sheet.css" }));
vi.mock("./credits.css?url", () => ({ default: "/credits.css" }));

const team = { id: "local", name: "Otters", hone: "training" as const };

function Open() {
  const open = useCreditTeams({ surface: "gameday", guild: "server" }, [team]);
  return open.map(({ team, left }) => `${team.id} ${left ?? "unknown"}`);
}

it("keeps a team without Hone+ while its balance cannot be read", async () => {
  const client = new QueryClient();
  await client.prefetchQuery({
    queryKey: [
      ...workspaceKey("server"),
      "credits",
      "left",
      "gameday",
      team.id,
    ],
    queryFn: () => Promise.reject(new Error("Offline")),
    retry: false,
  });
  expect(
    renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <Open />
      </QueryClientProvider>,
    ),
  ).toBe("local unknown");
  client.clear();
});
