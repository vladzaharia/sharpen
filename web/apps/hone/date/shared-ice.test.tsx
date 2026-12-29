import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { SharedIce } from "./shared-ice";

vi.mock("./scrimmage.css?url", () => ({ default: "/scrimmage.css" }));

const overlaps = [9, 17, 21, 44, 61, 88, 96].map((number, i) => ({
  number,
  time: `${9 - i}:00`,
  percent: 90 - i * 10,
}));

it("tells who shared the ice, and presses only a jersey that opens", () => {
  const plain = renderToStaticMarkup(<SharedIce overlaps={overlaps} />);
  expect(plain).toContain('aria-label="#9, 9:00"');
  expect(plain).toContain("1 more jersey");
  expect(plain).not.toContain("#96");
  expect(plain.match(/<button/g)).toHaveLength(1);

  const linked = renderToStaticMarkup(
    <SharedIce
      overlaps={overlaps}
      you={17}
      choose={(number) => (number === 9 ? () => {} : undefined)}
    />,
  );
  expect(linked).toContain('aria-label="#17, you, 8:00"');
  expect(linked.match(/<button/g)).toHaveLength(2);
  expect(renderToStaticMarkup(<SharedIce overlaps={[]} />)).toBe("");
});
