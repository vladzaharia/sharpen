import { describe, expect, it, vi } from "vitest";
import { parseReplace } from "../src/emoji-replace";

const keys = Object.keys(
  import.meta.glob<string>("../assets/emojis/*.png", {
    eager: true,
    query: "?inline",
    import: "default",
  }),
).map((file) => /([^/]+)\.png$/.exec(file)?.[1] ?? "");

describe("register-emojis --replace", () => {
  it("selects the emojis to replace by name without any request", () => {
    const fetched = vi.spyOn(globalThis, "fetch");
    expect(parseReplace(["--other"])).toBeUndefined();
    const hollows = parseReplace(["--replace", "^hollow_"]);
    expect(keys.filter((key) => hollows?.test(key)).length).toBe(18);
    const all = parseReplace(["x", "--replace", "^(hollow_|sharpen_scan$)"]);
    expect(all?.test("sharpen_scan")).toBe(true);
    expect(all?.test("sharpen_blade")).toBe(false);
    expect(fetched).not.toHaveBeenCalled();
    fetched.mockRestore();
  });
  it("rejects a missing pattern", () => {
    expect(() => parseReplace(["--replace"])).toThrow("regular expression");
    expect(() => parseReplace(["--replace", "--x"])).toThrow(
      "regular expression",
    );
  });
});
