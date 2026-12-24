import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Door } from "../web/shell/door";
import { usePane } from "../web/shell/frame";
import { Shell, type ShellProps } from "../web/shell/shell";

// The palette asks the window how wide it is, and is not what is looked at here.
vi.mock("../web/shell/everything", async (original) => ({
  ...(await original<object>()),
  Everything: () => null,
}));

function Beside() {
  const { pane, quiet } = usePane();
  return <p data-probe>{pane || quiet ? "beside" : "sheet"}</p>;
}

async function drawn(page: () => ReactNode) {
  const router = createRouter({
    routeTree: createRootRoute({ component: page }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
    isServer: true,
  });
  await router.load();
  return html(<RouterProvider router={router} />);
}
const signal = {
  on: true,
  waiting: 0,
  sent: 0,
  still: false,
  retry: async () => true,
};

describe("what stands beside a page", () => {
  it("is asked of the pane in Home's frame, which is in no app", async () => {
    const page = await drawn(() => (
      <Door signal={signal}>
        <Beside />
      </Door>
    ));
    expect(page).toContain("<p data-probe=");
    expect(page).toContain('class="shell-door__side" aria-label="Details"');
  });

  it("is asked of the pane in an app's frame too", async () => {
    const page = await drawn(() => (
      <Shell
        app="player"
        level={undefined}
        entries={[]}
        bar={{ next: "/", main: undefined }}
        jobs={[]}
        viewer={{ name: "Sam" } as ShellProps["viewer"]}
        teams={new Map()}
        account={{} as ShellProps["account"]}
        signal={signal}
      >
        <Beside />
      </Shell>
    ));
    expect(page).toContain("<p data-probe=");
  });

  it("is not there outside a frame", () => {
    expect(() => html(<Beside />)).toThrow("Outside a frame");
  });
});
