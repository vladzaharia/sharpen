import { describe, expect, it } from "vitest";
import { webUrl } from "../src/discord-layout";
import { labelCode, labelUrl } from "../src/labels";
import { CANONICAL_ORIGIN } from "../src/origin";

describe("canonical origin", () => {
  it("is the origin of generated label and Discord links", () => {
    expect(CANONICAL_ORIGIN).toBe("https://sharpen.here");
    expect(labelUrl("0123456789AB")).toBe(
      "https://sharpen.here/s/0123456789AB",
    );
    expect(webUrl("/apps/sharpening", "123")).toBe(
      "https://sharpen.here/apps/sharpening?guild=123",
    );
  });
  it("accepts label URLs on allowed origins and refuses other hosts", () => {
    const allowed = [CANONICAL_ORIGIN, "http://127.0.0.1:8813"];
    expect(labelCode(labelUrl("0123456789ab"), allowed)).toBe("0123456789AB");
    expect(labelCode("http://127.0.0.1:8813/s/0123456789AB", allowed)).toBe(
      "0123456789AB",
    );
    expect(labelCode("https://sharpen.example/s/0123456789AB", allowed)).toBe(
      undefined,
    );
    expect(
      labelCode("https://sharpen.here.evil.example/s/0123456789AB", allowed),
    ).toBe(undefined);
    expect(labelCode("https://sharpen.here/s/short", allowed)).toBe(undefined);
  });
});
