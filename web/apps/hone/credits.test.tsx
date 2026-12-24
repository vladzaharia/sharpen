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

function Listed({ hone }: { hone?: "plus" | "training" }) {
  const open = useCreditTeams(
    { surface: "gameday", guild: "server" },
    [{ ...team, hone }],
    true,
  );
  return open.map(({ team, left }) => `${team.id} ${left}`);
}

it.each([
  ["lists a team with Hone and nothing used", undefined, "local 0"],
  ["leaves out a team without Hone and nothing used", "training" as const, ""],
])("%s", (_, hone, shown) => {
  const client = new QueryClient();
  client.setQueryData(
    [...workspaceKey("server"), "credits", "left", "gameday", team.id],
    { balance: { available: 0 }, entries: [], months: ["2026-12"] },
  );
  expect(
    renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <Listed hone={hone} />
      </QueryClientProvider>,
    ),
  ).toBe(shown);
  client.clear();
});
