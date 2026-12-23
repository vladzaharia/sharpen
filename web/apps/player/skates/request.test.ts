import { expect, it } from "vitest";
import { askingOf } from "./request";

it("drops a choice that was asked for already", () => {
  const skates = (requests: { hollowId: string }[]) =>
    ({
      data: {
        current: null,
        saved: null,
        requests,
        hollows: [
          { id: "radius-1_2", label: '1/2"', available: false },
          { id: "radius-5_8", label: '5/8"', available: false },
        ],
      },
    }) as unknown as Parameters<typeof askingOf>[1];
  expect(askingOf("radius-5_8", skates([]))).toBe("radius-5_8");
  expect(askingOf("radius-5_8", skates([{ hollowId: "radius-5_8" }]))).toBe(
    "radius-1_2",
  );
});
