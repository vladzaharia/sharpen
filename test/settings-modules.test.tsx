import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MODULE_ON_EFFECT, TEAMS_UNAVAILABLE_NOTICE } from "../src/copy";
import type { ManagerSettings } from "../web/client";
import { ModulesSection } from "../web/settings/modules";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.here/settings"));
});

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
    csrf: "c",
    enabledModules,
    actor: { canSwitchModules },
    teamModule: { broken, counts: {} },
  }) as unknown as ManagerSettings;

const html = (data: ManagerSettings) =>
  renderToStaticMarkup(<ModulesSection data={data} />);

describe("module switches", () => {
  it("says what turning a module on brings back, only beside an off switch", () => {
    const out = html(settings(["team", "sharpening"]));
    expect(out).toContain(MODULE_ON_EFFECT["stick-puck"]);
    expect(out).not.toContain(MODULE_ON_EFFECT.team);
    expect(out).not.toContain(MODULE_ON_EFFECT.sharpening);
  });

  it("announces unavailable Teams above the panel, not inside it", () => {
    const out = html(settings(["team", "sharpening"], true));
    const notice = out.indexOf(TEAMS_UNAVAILABLE_NOTICE);
    expect(notice).toBeGreaterThanOrEqual(0);
    expect(notice).toBeLessThan(out.indexOf("panel"));
    expect(out.match(/notice/g)?.length).toBeGreaterThan(0);
  });

  it("shows no notice when Teams works or the person cannot switch modules", () => {
    expect(html(settings(["team"]))).not.toContain(TEAMS_UNAVAILABLE_NOTICE);
    expect(html(settings(["team"], true, false))).not.toContain(
      TEAMS_UNAVAILABLE_NOTICE,
    );
  });
});
