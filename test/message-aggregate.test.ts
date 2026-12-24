import { expect, it } from "vitest";
import { press, text, view } from "../src/discord/parts";
import { aggregateViolations } from "./message-aggregate";

const ways = [press("back", "a"), press("next", "b")] as const;
const pages = (draw: (body: ReturnType<typeof text>) => unknown) =>
  Array.from({ length: 12 }, (_, at) =>
    draw(text(`Page ${String.fromCharCode(65 + at)}`)),
  );
const told = (...labels: string[]) =>
  labels.map((label) => expect.stringContaining(`: ${label} (`));

it("does not count the way back at the end of a private page", () => {
  expect(
    aggregateViolations(pages((body) => view({ body: [body], ways }))),
  ).toEqual([]);
});

it("knows a private page that changes in place by its buttons", () => {
  const place = [
    press("back", "tm:me:t1:train"),
    press("next", "tm:dm:1:-:next"),
  ] as const;
  expect(
    aggregateViolations(
      pages((body) => ({
        ...view({ body: [body], ways: place }),
        flags: 32768,
      })),
    ),
  ).toEqual([]);
});

it("counts the same buttons anywhere else", () => {
  // In a message everybody sees.
  expect(
    aggregateViolations(
      pages((body) => ({ ...view({ body: [body], ways }), flags: 32768 })),
    ),
  ).toEqual(told("Back", "Next"));
  // Above the last row.
  expect(
    aggregateViolations(
      pages((body) =>
        view({
          body: [body, { type: 1, components: [press("back", "a")] }],
          ways: [press("undo", "b")],
        }),
      ),
    ),
  ).toEqual(told("Back", "Undo"));
});

it("counts a last row that holds any other button", () => {
  expect(
    aggregateViolations(
      pages((body) =>
        view({ body: [body], ways: [press("back", "a"), press("undo", "b")] }),
      ),
    ),
  ).toEqual(told("Back", "Undo"));
});
