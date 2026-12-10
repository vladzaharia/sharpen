import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("location", {
    origin: "https://sharpen.example",
    search: "",
    pathname: "/",
  });
});

import { ApiError, appsQuery, get } from "../web/client";
import { Empty, ErrorBoundary, Failure, Pending } from "../web/ui";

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

  it("the error boundary shows Failure instead of React's error screen", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(
      ErrorBoundary.getDerivedStateFromError(new Error("boom")).error,
    ).toBeInstanceOf(Error);
    const boundary = new ErrorBoundary({ children: null });
    boundary.state = { error: new Error("boom") };
    const html = renderToStaticMarkup(boundary.render());
    expect(html).toContain("Something went wrong");
    expect(html).toContain("Try again");
    spy.mockRestore();
  });
});
