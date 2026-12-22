import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { clock } from "../src/core/game-clock";
import type { ModuleId } from "../src/core/module-registry";
import type { Attempt, SyncSource } from "../src/sync-history";
import type { OfficeHome } from "../web/client";
import { syncOverview } from "../web/office-home";
import { HomeSummary } from "../web/overview";

const viewer = vi.hoisted(() => ({
  guild: "club",
  manager: true,
  administrator: true,
  operator: true,
  scheduler: true,
  enabledModules: ["sharpening", "team", "stick-puck"] as ModuleId[],
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    search,
    children,
  }: {
    to: string;
    params?: Record<string, string>;
    search: Record<string, string | undefined>;
    children: React.ReactNode;
  }) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(search))
      if (value !== undefined) query.set(key, value);
    return (
      <a href={`${to.replace("$section", params?.section ?? "")}?${query}`}>
        {children}
      </a>
    );
  },
  useSearch: () => ({ team: "old-team" }),
}));
vi.mock("../web/client", () => ({
  ApiError: class extends Error {},
  workspaceKey: () => [],
}));
vi.mock("../web/workspace", () => ({
  scopedSearch: (
    _: unknown,
    guild: string,
    values: Record<string, string>,
  ) => ({ guild, ...values }),
  useWorkspace: () => viewer,
}));

const server = {
  modulesOn: 3,
  roles: 4,
  channels: 2,
  unavailable: [],
  teams: { count: 1, held: 2 },
  ice: { rinks: null },
};
const sharpening = {
  completed: 10,
  served: 8,
  requests: 1,
  lowRings: 3,
  failedPanels: 2,
};
const home = {
  timeZone: "America/New_York",
  server,
  registered: 9,
  sharpening,
};
const source = (id: string, ...attempts: Attempt["outcome"][]): SyncSource => ({
  id,
  name: "North Shore",
  task: id === "members" ? "Members" : "Results",
  attempts: attempts.map((outcome, index) => ({
    id: String(index),
    outcome,
    at: Date.parse("2030-01-01T12:00:00Z") - index * 60_000,
  })),
});
const failing = source('["team","results"]', "Failed", "Failed");
const render = (
  data: OfficeHome = home,
  history: SyncSource[] = [failing],
  grants: Partial<typeof viewer> = {},
) => {
  const before = { ...viewer };
  Object.assign(viewer, grants);
  try {
    return renderToStaticMarkup(
      <HomeSummary
        data={data}
        syncs={syncOverview(history)}
        retry={vi.fn()}
        fetching={false}
      />,
    );
  } finally {
    Object.assign(viewer, before);
  }
};

describe("Front Office totals", () => {
  it("links completed work, registrations and actionable exceptions to the right server", () => {
    const html = render();
    for (const path of [
      "/settings?guild=club",
      "/profiles?guild=club&amp;registered=1",
      "/sessions?guild=club&amp;view=reports&amp;by=hollow",
      "/sessions?guild=club&amp;view=reports&amp;by=people",
      "/settings/sharpening?guild=club&amp;part=posts",
      "/league?guild=club&amp;part=review",
      "/hollows?guild=club",
      "/requests?guild=club",
      "/settings/ice-times?guild=club&amp;part=rinks",
      "/settings/time?guild=club",
      "/sync-history?guild=club&amp;status=failed",
      `/sync-history?guild=club&amp;source=${encodeURIComponent(failing.id)}`,
    ])
      expect(html).toContain(path);
    for (const text of [
      "2 league changes",
      "1 hollow request",
      "2 posts failed",
      "3 low rings",
      "8 people served",
      "Eastern time",
      "Choose area",
      "1 team",
      "Failed sync",
    ])
      expect(html).toContain(text);
    expect(html).not.toMatch(/old-team|reservation|next game|Scan/i);
  });

  it("keeps manager settings and private operator work behind their own grants", () => {
    const operator = render(home, [failing], {
      manager: false,
      administrator: false,
    });
    expect(operator).toContain("/labels");
    expect(operator).toContain("People served");
    expect(operator).not.toMatch(
      /Server settings|Modules on|Failed sync|Recent syncs|league|rinks|North Shore/,
    );
    const manager = render(home, [failing], {
      administrator: false,
      operator: false,
    });
    expect(manager).toContain("Registered profiles");
    expect(manager).toContain("Server settings");
    expect(manager).not.toMatch(
      /view=reports|hollow request|people served|posts failed|Ice times/,
    );
  });

  it("retains actions when modules are off and distinguishes zero from missing", () => {
    const off = render(
      {
        timeZone: home.timeZone,
        server: { modulesOn: 0, roles: 1, channels: 0, unavailable: [] },
      },
      [],
      { enabledModules: [] },
    );
    expect(off).toContain("Server settings");
    expect(off).toContain("No sync history.");
    expect(off).not.toMatch(
      /Enabled modules|Needs attention|Registered profiles|Failed sync/,
    );
    const empty = render({
      ...home,
      registered: 0,
      server: { ...server, teams: { count: 0 }, ice: { rinks: 0 } },
      sharpening: {
        completed: 0,
        served: 0,
        requests: 0,
        lowRings: 0,
        failedPanels: 0,
      },
    });
    expect(empty).toContain("Registered profiles");
    expect(empty).toContain("0 rinks");
    expect(empty).toContain("0 people served");
    expect(empty).not.toMatch(/Choose area|Needs attention|Try again/);
  });

  it("keeps unavailable modules and incomplete ring counts out of the totals", () => {
    const html = render(
      {
        ...home,
        server: {
          ...server,
          teams: undefined,
          ice: undefined,
          unavailable: ["team", "stick-puck"],
        },
        sharpening: { ...sharpening, lowRings: null },
      },
      [],
      { enabledModules: ["sharpening"] },
    );
    expect(html).toContain("Unavailable");
    expect(html).toContain("Try again");
    expect(html).toContain("8 people served");
    expect(html).not.toMatch(/low ring|\/teams\\?|\/league|\/ice-times/);
  });
});

describe("Sync summaries", () => {
  it("distinguishes skipped, recovered, retrying, missing and unavailable histories", () => {
    const rows = [
      failing,
      source("past", "Updated", "Skipped", "Retrying"),
      source("retry", "Retrying", "Failed"),
      source("skipped", "Skipped", "Failed"),
      source("empty"),
      { ...source("private", "Failed"), unavailable: true },
    ];
    const summary = syncOverview(rows);
    expect(summary.failed).toBe(1);
    expect(summary.unavailable).toBe(1);
    expect(summary.sources.map((row) => row.status)).toEqual([
      "Failed",
      "Recovered",
      "Retrying",
      "Skipped",
      "No sync yet",
      "Unavailable",
    ]);
    expect(summary.sources.at(-1)?.attempts).toEqual([]);
    expect(render(home, rows)).not.toContain("Failed sync");
  });
  it("reads a trace oldest first without truncating or reordering the full log", () => {
    const row = source("members", ...Array<"Updated">(12).fill("Updated"));
    const summary = syncOverview([row]);
    expect(summary.sources[0]?.attempts.map((a) => a.id)).toEqual([
      "9",
      "8",
      "7",
      "6",
      "5",
      "4",
      "3",
      "2",
      "1",
      "0",
    ]);
    expect(row.attempts).toHaveLength(12);
    expect(row.attempts[0]?.id).toBe("0");
    const html = render(home, [row]);
    expect(html.match(/data-outcome=/g)).toHaveLength(10);
    expect(html).toContain("6:51 AM EST Updated");
    expect(html).toContain("7:00 AM EST Updated");
  });
});
describe("club clock", () => {
  it("keeps the correct period across midnight and noon", () => {
    const at = (local: string) =>
      clock(Date.parse(`2030-01-01T${local}:00-08:00`) / 1000);
    expect(at("21:30")).toEqual("9:30\u00a0PM");
    expect(at("00:05")).toEqual("12:05\u00a0AM");
    expect(at("12:00")).toEqual("12:00\u00a0PM");
  });
});
