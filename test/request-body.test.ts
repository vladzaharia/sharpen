import { describe, expect, it, vi } from "vitest";
import { bodyText, jsonObject } from "../src/request-body";

function streamRequest(bytes: Uint8Array, cancel = vi.fn()) {
  return new Request("https://example.test", {
    method: "POST",
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      },
      pull(controller) {
        controller.close();
      },
      cancel,
    }),
  });
}

describe("request body limits", () => {
  it("decodes a split UTF-8 sequence at the byte limit", async () => {
    const json = JSON.stringify({ name: "René" });
    const bytes = new TextEncoder().encode(json);
    await expect(
      jsonObject(streamRequest(bytes), bytes.length),
    ).resolves.toEqual({ name: "René" });
  });
  it("cancels a stream as soon as it passes the byte limit", async () => {
    const cancel = vi.fn();
    const bytes = new TextEncoder().encode("ééééé");
    await expect(bodyText(streamRequest(bytes, cancel), 4)).rejects.toThrow(
      "Request too large.",
    );
    expect(cancel).toHaveBeenCalledOnce();
  });
});
