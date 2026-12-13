import { QueryObserver } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, workspaceKey } from "./client";
import { QueryContent } from "./dashboard";
import { queryClient } from "./query-client";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example" });
});
vi.mock("./workspace", () => ({
  SignIn: () => <a href="/auth">Sign in</a>,
}));

const key = [...workspaceKey("one"), "team", "ice"];
const other = [...workspaceKey("two"), "team", "ice"];
const member = "Private member";
const fail = (status: number) => {
  throw new ApiError("Read failed.", status);
};

afterEach(() => queryClient.clear());

describe("private reads", () => {
  it.each(
    [
      ["apps"],
      ["servers", true],
      ["servers", false],
      ["label-owner", "code"],
      ["platform", "servers"],
      ["platform", "audit"],
      ["platform", "server", "one"],
    ].map((queryKey) => ({ queryKey })),
  )(
    "retires $queryKey data on denial but not a service interruption",
    async ({ queryKey }) => {
      let status = 503;
      queryClient.setQueryData(queryKey, member);
      const observer = new QueryObserver<string>(queryClient, {
        queryKey,
        queryFn: async () => fail(status),
        refetchOnMount: false,
        retry: false,
      });
      const stop = observer.subscribe(() => {});
      try {
        expect((await observer.refetch()).data).toBe(member);
        status = 403;
        expect((await observer.refetch()).data).toBeUndefined();
        status = 503;
        expect((await observer.refetch()).data).toBeUndefined();
      } finally {
        stop();
      }
    },
  );

  it.each([401, 403, 404])(
    "forgets a %i denial while observed, then recovers once",
    async (status) => {
      queryClient.setQueryData(key, member);
      queryClient.setQueryData(other, "Other server");
      let reply = status;
      const read = vi.fn(async () =>
        reply === 200 ? "Restored member" : fail(reply),
      );
      const observer = new QueryObserver(queryClient, {
        queryKey: key,
        queryFn: read,
        refetchOnMount: false,
        retry: false,
      });
      const stop = observer.subscribe(() => {});
      try {
        const denied = await observer.refetch();
        expect(denied.error).toMatchObject({ status });
        expect(denied.data).toBeUndefined();
        // The component also protects the render between the failure and cache eviction.
        const prior = { ...denied, data: member };
        const html = renderToStaticMarkup(
          <QueryContent query={prior as typeof denied}>
            {(value) => <p>{value}</p>}
          </QueryContent>,
        );
        expect(html).toContain("Read failed.");
        expect(html).not.toContain(member);
        if (status === 401) expect(html).toContain("Sign in");
        expect(queryClient.getQueryData(other)).toBe("Other server");
        reply = 503;
        expect((await observer.refetch()).data).toBeUndefined();
        reply = 200;
        expect((await observer.refetch()).data).toBe("Restored member");
        expect(read).toHaveBeenCalledTimes(3);
      } finally {
        stop();
      }
    },
  );

  it("keeps a recoverable outage visible alongside the last good read", async () => {
    queryClient.setQueryData(key, member);
    const observer = new QueryObserver<string>(queryClient, {
      queryKey: key,
      queryFn: async () => fail(503),
      retry: false,
    });
    const query = await observer.refetch();
    expect(query.data).toBe(member);
    const html = renderToStaticMarkup(
      <QueryContent query={query}>{(value) => <p>{value}</p>}</QueryContent>,
    );
    expect(html).toContain(member);
    expect(html).toContain("Retry");
  });

  it("does not keep an inactive denied read for a later mount", async () => {
    queryClient.setQueryData(key, member);
    await expect(
      queryClient.fetchQuery({
        queryKey: key,
        queryFn: async () => fail(403),
        staleTime: 0,
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(queryClient.getQueryData(key)).toBeUndefined();
    await expect(
      queryClient.fetchQuery({
        queryKey: key,
        queryFn: async () => fail(503),
        retry: false,
      }),
    ).rejects.toMatchObject({ status: 503 });
    expect(queryClient.getQueryData(key)).toBeUndefined();
  });
});
