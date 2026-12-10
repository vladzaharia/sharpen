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

import { Launcher } from "../web/apps/launcher";
import { ApiError, appsQuery, get, request } from "../web/client";
import main from "../web/main.tsx?raw";
import router from "../web/router.tsx?raw";
import { Empty, ErrorBoundary, Failure, Pending } from "../web/ui";

vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQuery: () => ({
    data: { apps: [] },
    error: null,
    refetch: () => undefined,
  }),
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useSearch: () => ({}),
  useRouter: () => ({ history: { replace: () => undefined } }),
  useNavigate: () => () => undefined,
  Link: ({ children }: { children?: ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock("../web/workspace", () => ({
  useSignOut: () => ({ pending: false, signOut: () => undefined }),
  signInUrl: () => "/signin",
  ExternalLink: ({ children }: { children?: ReactNode }) => (
    <a href="/">{children}</a>
  ),
}));
vi.mock("../web/apps/shell", () => ({
  AppShell: ({ children }: { children?: ReactNode }) => <main>{children}</main>,
}));

const never = (_: unknown, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () =>
      reject(new DOMException("Aborted", "AbortError")),
    );
  });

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
    expect(html).toContain("Retry");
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

describe("the apps list", () => {
  beforeEach(() => {
    vi.stubGlobal("location", {
      origin: "https://sharpen.example",
      search: "",
      pathname: "/",
    });
  });
  it("treats a response with no dashboard field as no dashboard access", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ apps: [] })),
    );
    const query = appsQuery();
    const run = query.queryFn as unknown as (c: {
      signal: AbortSignal;
    }) => Promise<{ dashboard: string[] }>;
    const list = await run({ signal: new AbortController().signal });
    expect(list.dashboard).toEqual([]);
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
    const Boom = (): ReactNode => {
      throw new Error("boom");
    };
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

  it("the launcher renders for a response with no dashboard field", () => {
    const html = renderToStaticMarkup(<Launcher />);
    expect(html).not.toContain("Dashboard");
    expect(html).toContain("app-launcher");
  });

  it("Pending reserves room only when asked", () => {
    expect(renderToStaticMarkup(<Pending />)).not.toContain("pending--page");
    expect(renderToStaticMarkup(<Pending page />)).toContain("pending--page");
  });

  it("Empty can name its content", () => {
    const html = renderToStaticMarkup(
      <Empty heading="Hollows">None yet.</Empty>,
    );
    expect(html.indexOf("Hollows")).toBeLessThan(html.indexOf("None yet."));
    expect(renderToStaticMarkup(<Empty>None yet.</Empty>)).not.toContain("<h3");
  });
});
