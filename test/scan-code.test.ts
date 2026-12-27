import { describe, expect, it } from "vitest";
import {
  CODE_ERROR,
  changedMeanwhile,
  faultOf,
  LABEL_ERROR,
  OTHER_CLUB_ERROR,
  parseCode,
} from "../web/apps/sharpening/scan-code";

const origin = "https://grind.sharpen.here";

describe("what a scan reads", () => {
  it("takes a bare code in either case, and the address on a label", () => {
    expect(parseCode(" nztnxt8tvdkw ", origin)).toBe("NZTNXT8TVDKW");
    expect(parseCode(`${origin}/s/NZTNXT8TVDKW`, origin)).toBe("NZTNXT8TVDKW");
  });
  it("refuses an address of somebody else and a code that is not one", () => {
    expect(() =>
      parseCode("https://example.com/s/NZTNXT8TVDKW", origin),
    ).toThrow(LABEL_ERROR);
    expect(() => parseCode("", origin)).toThrow(CODE_ERROR);
    expect(() => parseCode("NZTNXT8TVDK", origin)).toThrow(CODE_ERROR);
    expect(() => parseCode("NZTNXT8TVDKU", origin)).toThrow(CODE_ERROR);
  });
});

describe("the screen of a refused lookup", () => {
  it("tells a revoked label from an unknown or refused one", () => {
    expect(faultOf("This label was revoked.", 400)).toBe("revoked");
    expect(faultOf("Label not found.", 404)).toBe("unknown");
    expect(faultOf("Label unavailable.", 403)).toBe("unavailable");
    expect(faultOf(OTHER_CLUB_ERROR, 403)).toBe("otherclub");
    expect(faultOf("Sign in again.", 401)).toBe("signin");
    expect(faultOf("Failed to fetch")).toBe("lookup");
  });
  it("knows an assignment that changed meanwhile", () => {
    expect(
      changedMeanwhile(
        "This label's assignment changed. Refresh before assigning it.",
        400,
      ),
    ).toBe(true);
    expect(changedMeanwhile("Label changed.", 412)).toBe(true);
    expect(changedMeanwhile("A profile can have up to 20 labels.", 400)).toBe(
      false,
    );
  });
});
