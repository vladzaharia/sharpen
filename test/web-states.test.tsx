import type { HistoryLocation } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("location", {
    origin: "https://sharpen.example",
    search: "",
    pathname: "/",
  });
});

import { MyApps } from "../web/apps/home/apps";
import { ApiError, get, request } from "../web/client";
import main from "../web/main.tsx?raw";
import router from "../web/router.tsx?raw";
import { Empty, ErrorBoundary, Failure, Pending } from "../web/ui";

vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useIsFetching: () => 0,
  useQueryClient: () => ({}),
  useQuery: () => ({
    data: { apps: [] },
    isSuccess: true,
    isFetchedAfterMount: true,
    error: null,
    refetch: () => undefined,
  }),
}));
vi.mock("@tanstack/react-router", async (original) => {
  const router = await original<typeof import("@tanstack/react-router")>();
  const history = router.createMemoryHistory({ initialEntries: ["/apps"] });
  return {
    ...router,
    useSearch: () => ({}),
    useRouter: () => ({ history }),
    useLocation: (options?: {
      select?: (location: HistoryLocation) => unknown;
    }) =>
      options?.select ? options.select(history.location) : history.location,
    useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
      select({ location: history.location, matches: [] }),
    useNavigate: () => () => undefined,
    Link: ({ children }: { children?: ReactNode }) => (
      <a href="/">{children}</a>
    ),
  };
});
vi.mock("../web/offline/signal", async (original) => ({
  ...(await original<typeof import("../web/offline/signal")>()),
  useSignal: () => ({ on: true, waiting: 0, retry: async () => true }),
}));
// A style file has no address here.
vi.mock("../web/shell/styles", () => ({ Styles: () => null }));
vi.mock("../web/workspace", async (original) => ({
  ...(await original<typeof import("../web/workspace")>()),
  useMembershipRefresh: () => () => undefined,
}));
const never = (_: unknown, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () =>
      reject(new DOMException("Aborted", "AbortError")),
    );
  });

const Boom = (): ReactNode => {
  throw new Error("boom");
};

describe("a load that never answers", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.stubGlobal("location", {
      origin: "https://sharpen.example",
      search: "",
      pathname: "/",
    });
  });

  it("becomes an error the shared Failure can show, and is not retried", async () => {
    vi.stubGlobal("fetch", vi.fn(never));
    const result = get("/api/apps").then(
      () => undefined,
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(60_000);
    const error = await result;
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(408);
    const html = renderToStaticMarkup(
      <Failure error={error as ApiError} retry={() => undefined} />,
    );
    expect(html).toContain("Try again");
    expect(html).not.toContain("Loading");
  });

  it("leaves a caller's own abort alone", async () => {
    vi.stubGlobal("fetch", vi.fn(never));
    const controller = new AbortController();
    const result = get("/api/apps", { signal: controller.signal }).then(
      () => undefined,
      (error: unknown) => error,
    );
    controller.abort();
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).not.toBeInstanceOf(ApiError);
  });
});

describe("request timeouts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("location", {
      origin: "https://sharpen.example",
      search: "",
      pathname: "/",
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.stubGlobal("location", {
      origin: "https://sharpen.example",
      search: "",
      pathname: "/",
    });
  });
  it("times out a read but never a write", async () => {
    vi.stubGlobal("fetch", vi.fn(never));
    const read = request("/api/x").then(
      () => undefined,
      (error: unknown) => error,
    );
    let wrote = false;
    void request("/api/x", { method: "POST" }).then(
      () => {
        wrote = true;
      },
      () => {
        wrote = true;
      },
    );
    await vi.advanceTimersByTimeAsync(60_000);
    expect(((await read) as ApiError).status).toBe(408);
    expect(wrote).toBe(false);
  });
});

describe("shared states", () => {
  it("Pending is a quiet status", () => {
    expect(renderToStaticMarkup(<Pending />)).toContain('role="status"');
  });

  it("Empty puts the fact first and the single action after it", () => {
    const html = renderToStaticMarkup(
      <Empty action={<button type="button">Add</button>}>No sessions.</Empty>,
    );
    expect(html.indexOf("No sessions.")).toBeLessThan(html.indexOf("Add"));
  });

  it("the error boundary shows Failure in place of a child that throws", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let thrown: unknown;
    try {
      renderToStaticMarkup(<Boom />);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    const boundary = new ErrorBoundary({ children: <Boom /> });
    boundary.state = ErrorBoundary.getDerivedStateFromError(thrown as Error);
    const html = renderToStaticMarkup(boundary.render());
    expect(html).toContain("Something went wrong");
    expect(html).toContain("Try again");
    spy.mockRestore();
  });

  it("the boundary wraps the app root and the router shows the same screen", () => {
    expect(main).toMatch(
      /<ErrorBoundary>[\s\S]*<RouterProvider[\s\S]*<\/ErrorBoundary>/,
    );
    expect(router).toContain("defaultErrorComponent: Crashed");
  });

  it("My apps renders for a response with no dashboard field", () => {
    vi.stubGlobal("location", new URL("https://sharpen.example/apps"));
    const html = renderToStaticMarkup(<MyApps />);
    expect(html).not.toContain("Dashboard");
    expect(html).toMatch(
      /<button[^>]*aria-label="Theme picker"[^>]*aria-expanded="false"/,
    );
    expect(html).toContain(
      "<span>No apps for </span><span>this account</span>",
    );
    expect(html).toContain("Try again");
    expect(html).toContain("App guide");
  });

  it("Pending reserves room only when asked", () => {
    expect(renderToStaticMarkup(<Pending />)).not.toContain("pending--page");
    vi.stubGlobal("location", new URL("http://localhost/apps/player"));
    const page = renderToStaticMarkup(<Pending page />);
    vi.unstubAllGlobals();
    expect(page).toContain("pending--page");
    expect(page).toContain("Loading Next");
  });

  it("Empty can name its content", () => {
    const html = renderToStaticMarkup(
      <Empty heading="Hollows">None yet.</Empty>,
    );
    expect(html.indexOf("Hollows")).toBeLessThan(html.indexOf("None yet."));
    expect(renderToStaticMarkup(<Empty>None yet.</Empty>)).not.toContain("<h3");
  });
});
