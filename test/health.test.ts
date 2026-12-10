import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import worker from "../src/index";

describe("/health", () => {
  it("reports status, version and the deployed commit", async () => {
    const ctx = createExecutionContext();
    const response = await worker.fetch(
      new Request("https://sharpen.example/health"),
      env as unknown as Env,
      ctx,
    );
    // The directory bootstrap it starts finishes before storage is reset.
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "ok",
      service: "sharpen",
      version: "0.7.0",
      commit: "dev",
    });
  });
});
