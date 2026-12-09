import { describe, expect, it, vi } from "vitest";
import { commands } from "../src/commands";
import { registerCommands } from "../src/registration";

describe("Discord command registration", () => {
  it("respects Discord's rate limit and retries the same command", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockImplementation(async (_input, options) =>
        Response.json(options?.method === "GET" ? [] : { id: "command" }),
      );
    request.mockResolvedValueOnce(
      Response.json({ retry_after: 2.25 }, { status: 429 }),
    );
    const waits: number[] = [];
    await registerCommands(
      "application",
      "test-only",
      "guild",
      request,
      async (ms) => {
        waits.push(ms);
      },
    );
    expect(waits).toEqual([2250]);
    expect(request).toHaveBeenCalledTimes(commands.length + 2);
    expect(request.mock.calls[0]?.[1]?.body).toBe(
      request.mock.calls[1]?.[1]?.body,
    );
    expect(String(request.mock.calls.at(-1)?.[0])).toContain(
      "/guilds/guild/commands",
    );
  });
  it("stops on a rejected credential without retrying or exposing it", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 401 }));
    await expect(
      registerCommands("application", "test-only", undefined, request),
    ).rejects.toThrow("Discord returned 401");
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("removes retired slash commands while preserving the Activity entry point and unrelated commands", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockImplementation(async (_input, options) => {
        if (options?.method === "GET")
          return Response.json([
            { id: "1", name: "hollows", type: 1 },
            { id: "2", name: "sharpen-panel", type: 1 },
            { id: "3", name: "Launch", type: 4 },
            { id: "4", name: "other-command", type: 1 },
          ]);
        return options?.method === "DELETE"
          ? new Response(null, { status: 204 })
          : Response.json({ id: "command" });
      });
    await registerCommands("application", "test-only", undefined, request);
    expect(
      request.mock.calls
        .filter(([, options]) => options?.method === "DELETE")
        .map(([url]) => String(url)),
    ).toEqual([
      "https://discord.com/api/v10/applications/application/commands/1",
      "https://discord.com/api/v10/applications/application/commands/2",
    ]);
  });
});
