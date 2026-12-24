import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { rich } from "../web/apps/office/post-example";

describe("the words of an example post", () => {
  it("shows a name with marks as Discord shows it", () => {
    expect(html(rich(String.raw`A\_B \(c\) \*d\* \[e\]`))).toBe(
      "A_B (c) *d* [e]",
    );
    expect(html(rich(String.raw`**Ice\_Owls**`))).toBe(
      "<strong>Ice_Owls</strong>",
    );
  });
});
