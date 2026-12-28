import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GoalieOptions } from "../../../../src/team/coaching/video-api";
import { type Stage, StageContext } from "../../../shell/stage";
import type { HubData } from "../data";
import { Camera } from "./camera";
import { cameraGame, type Game } from "./model";

const signal = vi.hoisted(() => ({ on: true }));
const query = vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
  return vi.fn();
});
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQuery: query,
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
}));
vi.mock("../../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../../offline/signal")>()),
  useSignal: () => signal,
}));
vi.mock("./kits.css?url", () => ({ default: "/kits.css" }));
vi.mock("./video.css?url", () => ({ default: "/video.css" }));
vi.mock("../cost-sheet.css?url", () => ({ default: "/cost-sheet.css" }));

const latest: Game = {
  id: "current",
  kind: "game",
  startsAt: 11000,
  endsAt: 14600,
  rink: "Center",
  opponent: "Newest game",
};
const picked: Game = {
  id: "requested",
  kind: "practice",
  startsAt: 1000,
  endsAt: 4600,
  rink: "South",
  opponent: "Thursday practice",
};
const data = {
  guildId: "server",
  team: "club",
  name: "Club",
  practice: { roster: [{ id: "one", name: "First" }] },
} as HubData;
function camera(
  gameId?: string,
  games = [latest, picked],
  staff = false,
  fresh = true,
  sessionId?: string,
  session?: GoalieOptions["session"],
  held?: GoalieOptions["held"],
) {
  const options: GoalieOptions = {
    teamId: "club",
    upload: true,
    games,
    session,
    held,
    clips: [],
    ...(!staff && { self: "one" }),
  };
  query.mockImplementation(({ queryKey }: { queryKey: unknown[] }) =>
    queryKey.includes("credits")
      ? {}
      : { data: options, isFetchedAfterMount: fresh },
  );
  return renderToStaticMarkup(
    <StageContext value={{ setTop: vi.fn() } as unknown as Stage}>
      <Camera
        guild="server"
        data={data}
        gameId={gameId}
        staff={staff}
        sessionId={sessionId}
        visit={vi.fn()}
        go={vi.fn()}
        onBack={vi.fn()}
        refresh={vi.fn()}
      />
    </StageContext>,
  );
}

describe("Goalie camera game links", () => {
  it.each([false, true])(
    "resolves the exact current option only after authorization (staff %s)",
    (staff) => {
      expect(camera(undefined, [latest, picked], staff)).not.toMatch(
        /Newest game|Upload and analyze|type="file"/,
      );
      const loading = camera(picked.id, [latest, picked], staff, false);
      expect(loading).not.toMatch(
        /Newest game|Thursday practice|Upload and analyze/,
      );
      const html = camera(picked.id, [latest, picked], staff);
      expect(html).toContain("Thursday practice");
      expect(html).toContain("Upload and analyze");
      expect(html).not.toMatch(/Newest game|Game or practice/);
      expect(html).toContain(
        staff ? "Share with this goalie" : "Share my clip",
      );
      for (const games of [
        [latest],
        [],
        [latest, { ...picked, kind: "scrimmage" }],
        [picked, picked],
      ]) {
        const stale = camera(picked.id, games, staff);
        expect(stale).toContain("Game unavailable");
        expect(stale).not.toMatch(/Newest game|Upload and analyze|type="file"/);
      }
    },
  );
  it("opens a listed session only, with its original sheet and clock", () => {
    const id = "d".repeat(32);
    const session = {
      id,
      kind: "drop-in" as const,
      startsAt: 11000,
      endsAt: 14600,
      venue: "First Arena",
      surface: "North",
    };
    const html = camera(undefined, [latest], false, true, id, session);
    expect(html).toContain("Drop-in");
    expect(html).toContain("First Arena, North");
    expect(html).toContain("Sweater color");
    expect(html).toContain("Upload and analyze");
    expect(html).not.toMatch(/Newest game|Game or practice|Confirm sides/);
    for (const invalid of [undefined, { ...session, id: "e".repeat(32) }])
      expect(camera(undefined, [latest], false, true, id, invalid)).not.toMatch(
        /Newest game|Upload and analyze|type="file"/,
      );
    expect(camera(latest.id, [latest], false, true, id, session)).not.toContain(
      "Upload and analyze",
    );
  });
  it("says where a held clip stands", () => {
    const held = (state: "waiting" | "no") => [
      { id: state, gameId: picked.id, offset: 0, seconds: 221, state },
    ];
    const show = (state: "waiting" | "no") =>
      camera(
        picked.id,
        [picked],
        false,
        true,
        undefined,
        undefined,
        held(state),
      );
    expect(show("waiting")).toContain("Waiting for a Captain");
    expect(show("no")).toContain("Not confirmed");
    expect(show("no")).not.toContain("Waiting for a Captain");
  });
  it("limits the film shortcut to the goalie camera's event types and lengths", () => {
    expect(cameraGame({ ...latest, kind: "playoff" })).toBe(true);
    expect(cameraGame({ ...picked, endsAt: picked.startsAt + 10800 })).toBe(
      true,
    );
    expect(cameraGame({ ...picked, endsAt: picked.startsAt + 10801 })).toBe(
      false,
    );
    expect(cameraGame({ ...picked, kind: "scrimmage" })).toBe(false);
    expect(cameraGame({ ...picked, kind: "other" })).toBe(false);
  });
});
