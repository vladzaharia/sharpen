import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MethodList } from "../web/sign-in-methods";

describe("MethodList", () => {
  it("renders one row per method in order; renders nothing for none", () => {
    const out = renderToStaticMarkup(
      <MethodList
        methods={[
          { id: "discord", label: "Discord", identity: "skater" },
          { id: "discord", label: "Second", identity: "other" },
        ]}
      />,
    );
    expect(out.match(/<dt>/g)).toHaveLength(2);
    expect(out.indexOf("Discord")).toBeLessThan(out.indexOf("Second"));
    expect(out).toContain("<dd>skater</dd>");
    expect(out).not.toContain("<svg");
    expect(renderToStaticMarkup(<MethodList methods={[]} />)).toBe("");
  });
});
