import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveSheet } from "./profile-save";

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
vi.mock("./profile-sheet.css?url", () => ({ default: "/sheet.css" }));
vi.mock("./css/profile.css?url", () => ({ default: "/sheet.css" }));
vi.mock("./register.css?url", () => ({ default: "/sheet.css" }));
vi.mock("./season.css?url", () => ({ default: "/sheet.css" }));

import { StageContext } from "../../shell/stage";
import { HonePage } from "./hone";
import { MyProfile } from "./profile-sheet";
import { SettingsSide } from "./settings";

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
      <QueryClientProvider client={new QueryClient()}>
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
      <StageContext value={stage}>
        <HonePage />
      </StageContext>,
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
      data: { personId: null, teams: [] },
    };
    const html = side("credits");
    expect(html).toContain("No profile yet");
    expect(html).toContain(">Open my profile</a>");
  });
  it("has no way to Settings in a club without the team module", () => {
    expect(side("account")).toContain("stride-settings__back");
    state.teamOn = false;
    expect(side("account")).not.toContain("stride-settings__back");
  });
});

describe("one Save for the profile", () => {
  const run = async ({
    typed = "",
    refused = false,
    choosing = false,
    confirm = true,
  }) => {
    const did: string[] = [];
    let ask: (() => void) | undefined;
    await saveSheet(
      {
        unsaved: true,
        save: async () => {
          did.push("name");
          return () => did.push("said");
        },
      },
      {
        unsaved: true,
        value: typed,
        check: (confirmed) => {
          if (typed) return true;
          ask = confirmed;
          return false;
        },
        send: async (value) => {
          did.push(`phone:${value}`);
          return refused ? undefined : () => did.push("phone said");
        },
      },
      {
        choosing,
        close: () => did.push("close"),
        phoneRefused: () => did.push("show phone"),
        positions: () => did.push("show positions"),
      },
    );
    if (confirm) ask?.();
    await vi.advanceTimersByTimeAsync(0);
    return did;
  };
  it("saves the name too once clearing the phone is confirmed", async () => {
    expect(await run({})).toEqual(["name", "phone:", "said", "close"]);
    expect(await run({ confirm: false })).toEqual([]);
  });
  it("says the name saved when the phone is refused", async () => {
    expect(await run({ typed: "1", refused: true })).toEqual([
      "name",
      "phone:1",
      "said",
      "show phone",
    ]);
  });
  it("stays open on positions still waiting for a first choice", async () => {
    expect(await run({ typed: "1", choosing: true })).toEqual([
      "name",
      "phone:1",
      "said",
      "show positions",
    ]);
  });
});
