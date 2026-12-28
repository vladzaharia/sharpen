import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://stride.sharpen.here/hone"));
  return {
    teamOn: true,
    query: {} as Record<string, unknown>,
  };
});

vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQuery: () => state.query,
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => undefined,
  useSearch: () => ({}),
  useLocation: () => true,
  useRouterState: () => undefined,
  useRouter: () => ({ history: { back: () => undefined } }),
  Link: ({ children }: { children: React.ReactNode }) => (
    <a href="/">{children}</a>
  ),
}));
vi.mock("../../workspace", async (original) => ({
  ...(await original<typeof import("../../workspace")>()),
  useWorkspace: () => ({ guild: "g" }),
}));
vi.mock("../../../src/core/module-registry", async (original) => ({
  ...(await original<typeof import("../../../src/core/module-registry")>()),
  moduleOn: () => state.teamOn,
}));
vi.mock("../device/context", async (original) => ({
  ...(await original<typeof import("../device/context")>()),
  usePhone: () => undefined,
}));
vi.mock("../../shell/area", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../shell/area")>()),
  useSide: () => ({ replace: () => undefined }),
  sidePart: () => () => null,
  SideLink: ({ side, children }: { side: string; children: string }) => (
    <a href="/" data-side={side}>
      {children}
    </a>
  ),
}));
vi.mock("../../shell/side", () => ({
  Task: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <section>
      <h1>{title}</h1>
      {children}
    </section>
  ),
}));
vi.mock("./app", async (original) => ({
  ...(await original<typeof import("./app")>()),
  PlayerPage: ({
    title,
    children,
  }: {
    title: string;
    children: React.ReactNode;
  }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));
vi.mock("../../use-page-search", async (original) => ({
  ...(await original<typeof import("../../use-page-search")>()),
  usePageDefaults: () => undefined,
}));

vi.mock("../device/device.css?url", () => ({ default: "/sheet.css" }));
vi.mock("./settings.css?url", () => ({ default: "/sheet.css" }));
vi.mock("../hone/hub/home.css?url", () => ({ default: "/sheet.css" }));
vi.mock("../hone/film/plus.css?url", () => ({ default: "/sheet.css" }));
vi.mock("../hone/library.css?url", () => ({ default: "/sheet.css" }));
vi.mock("./me.css?url", () => ({ default: "/sheet.css" }));
vi.mock("./register.css?url", () => ({ default: "/sheet.css" }));
vi.mock("./season.css?url", () => ({ default: "/sheet.css" }));

import { attach } from "../../offline/attached";
import type { Offline } from "../../offline/client";
import { createSignal } from "../../offline/signal";
import { StageContext } from "../../shell/stage";
import { HonePage } from "./hone";
import { MyProfile } from "./profile-sheet";
import { SettingsSide } from "./settings";
import { strideSides } from "./sides";

const paused = {
  data: undefined,
  error: null,
  isError: false,
  isPending: true,
  isPaused: true,
  isSuccess: false,
  refetch: () => undefined,
};
const noop = () => undefined;
const stage = {
  setTop: noop,
  setLit: noop,
  setQuiet: noop,
  name: noop,
  arrive: noop,
};
/** The phone's store of saved answers, as every page of the app has it, with no signal. */
const offlineClient = () => {
  const client = new QueryClient();
  const signal = createSignal();
  signal.lost();
  attach(client, { signal, retry: async () => false } as unknown as Offline);
  return client;
};
const side = (name: string) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsSide name={name} rest="" onClose={() => undefined} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  state.teamOn = true;
  state.query = paused;
});

describe("opened without a signal", () => {
  it("says so on My profile, with Try again", () => {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={offlineClient()}>
        <MyProfile />
      </QueryClientProvider>,
    );
    expect(html).toContain("Try again");
  });
  it("says so in Settings", () => {
    expect(side("settings")).toContain("Try again");
  });
  it("titles training and says so", () => {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={offlineClient()}>
        <StageContext value={stage}>
          <HonePage />
        </StageContext>
      </QueryClientProvider>,
    );
    expect(html).toContain("<h1>Training</h1>");
    expect(html).toContain("Try again");
  });
});

describe("the sides of Settings", () => {
  it("titles Credits before the person arrives", () => {
    expect(side("credits")).toContain("<h1>Credits</h1>");
  });
  it("says there is no profile in Credits, and offers one", () => {
    state.query = {
      ...paused,
      isPaused: false,
      isPending: false,
      data: { personId: null, teams: [], blocked: [] },
    };
    const html = side("credits");
    expect(html).toContain("No profile yet");
    expect(html).toContain(">Open my profile</a>");
  });
  it("has no way to Settings when it was opened directly", () => {
    for (const name of ["account", "reminders", "duties", "blocked"])
      expect(side(name)).not.toContain("Back to Settings");
    state.teamOn = false;
    expect(side("account")).not.toContain("Back to Settings");
    expect(strideSides(false)).not.toHaveProperty("settings");
  });
});
