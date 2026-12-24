import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SuspendedStrip } from "./suspension";

const row = (left: number, appealable: boolean) => ({ left, appealable });

describe("the strip over a suspended player", () => {
  it("shows the games of the ruling open to appeal, with no button", () => {
    const mine = {
      rows: [row(2, false), row(5, true)],
    } as unknown as Parameters<typeof SuspendedStrip>[0]["mine"];
    const html = renderToStaticMarkup(<SuspendedStrip mine={mine} />);
    expect(html).toContain("5 games");
    expect(html).not.toContain("2 games");
    expect(html).not.toContain("<button");
  });
});
