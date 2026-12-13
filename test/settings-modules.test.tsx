import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MODULE_ON_EFFECT, TEAMS_UNAVAILABLE_NOTICE } from "../src/copy";
import type { ManagerSettings } from "../web/client";
import { ModulesSection } from "../web/settings/modules";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.here/settings"));
});

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useLocation: () => ({}),
}));
vi.mock("../web/workspace", () => ({ useWorkspace: () => ({ guild: "g" }) }));
vi.mock("../web/use-write", () => ({
  useWrite: () => ({
    mutate: () => undefined,
    reset: () => undefined,
    isPending: false,
    error: null,
  }),
}));

const settings = (
  enabledModules: string[],
  broken = false,
  canSwitchModules = true,
) =>
  ({
    scope: "manager",
    access: { administrator: canSwitchModules, manager: true },
    paused: false,
    csrf: "c",
    enabledModules,
    actor: { canSwitchModules },
    teamModule: { broken, counts: {} },
  }) as unknown as ManagerSettings;

const html = (data: ManagerSettings) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <ModulesSection data={data} />
    </QueryClientProvider>,
  );

describe("module switches", () => {
  it("puts what a switch changes in the confirmation, not beside the row", () => {
    const out = html(settings(["team", "sharpening"]));
    for (const text of Object.values(MODULE_ON_EFFECT))
      expect(out).not.toContain(text);
    expect(Object.values(MODULE_ON_EFFECT).join(" ")).not.toContain("again");
  });

  it("announces unavailable Teams above the panel, not inside it", () => {
    const out = html(settings(["team", "sharpening"], true));
    const notice = out.indexOf(TEAMS_UNAVAILABLE_NOTICE);
    expect(notice).toBeGreaterThanOrEqual(0);
    expect(notice).toBeLessThan(out.indexOf("settings-switches"));
    expect(out.match(/notice/g)?.length).toBeGreaterThan(0);
  });

  it("states the saved switch values and keeps manager and paused switches read only", () => {
    const enabled = settings(["team", "stick-puck"]);
    const out = html(enabled);
    expect(out.match(/role="switch"/g)).toHaveLength(3);
    expect(out.match(/<input[^>]* checked=""/g)).toHaveLength(2);
    expect(out).toMatch(/<input[^>]* name="team"[^>]* checked=""/);
    expect(out).toMatch(/<input[^>]* name="stick-puck"[^>]* checked=""/);
    expect(out).not.toContain("disabled");
    for (const view of [
      { ...enabled, paused: true },
      settings(["team"], false, false),
      { ...enabled, access: { ...enabled.access, administrator: false } },
    ]) {
      expect(html(view).match(/disabled=""/g)).toHaveLength(3);
    }
    expect(html(settings([], true)).match(/disabled=""/g)).toHaveLength(1);
    expect(html(settings(["team"], true))).not.toContain("disabled");
  });

  it("shows no notice when Teams works or the person cannot switch modules", () => {
    expect(html(settings(["team"]))).not.toContain(TEAMS_UNAVAILABLE_NOTICE);
    expect(html(settings(["team"], true, false))).not.toContain(
      TEAMS_UNAVAILABLE_NOTICE,
    );
  });
});
