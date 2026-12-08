import { describe, expect, it, vi } from "vitest";
import { commands } from "../src/commands";
import { registerCommands } from "../src/registration";

describe("Discord command registration", () => {
  it("respects Discord's rate limit and retries the same command", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json({ id: "command" }));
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
    expect(request).toHaveBeenCalledTimes(commands.length + 1);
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
});
