import { describe, expect, it } from "vitest";
import { balance, stack } from "./lines";

describe("the lines of a question", () => {
  const short = "Is the puck over before your skates?";
  it("breaks where the longest line stays shortest", () => {
    expect(balance(short.split(" "), 2)).toEqual([
      "Is the puck over",
      "before your skates?",
    ]);
  });
  it("takes more lines where there is more height than width", () => {
    expect(stack(short, 358, 110)).toHaveLength(2);
    expect(stack(short, 350, 230)).toHaveLength(3);
  });
  it("keeps every word, in order", () => {
    const long = "Did your teammate keep a skate back until the puck crossed?";
    expect(stack(long, 358, 130).join(" ")).toBe(long);
    expect(stack("Freeze?", 358, 130)).toEqual(["Freeze?"]);
  });
});
