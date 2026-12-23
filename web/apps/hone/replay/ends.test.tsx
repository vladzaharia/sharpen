import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Ends, endsPicked } from "./ends";
import { FilmSides } from "./sides";

const noop = () => {};

describe("which way we shoot", () => {
  it("asks about the first period while the film has no answer", () => {
    const html = renderToStaticMarkup(<Ends ask={noop} />);
    expect(html).toContain("In the first period, we shoot this way");
    expect(html).toContain(">Left<");
    expect(html).toContain(">Right<");
  });

  it("keeps the end we defend, the one we shoot away from", () => {
    expect(endsPicked("right")).toBe("left");
    expect(endsPicked("left")).toBe("right");
  });

  it("offers the answer back as the way to change it, for the first period only", () => {
    const html = renderToStaticMarkup(<Ends side="left" ask={noop} />);
    expect(html).toMatch(/<button[^>]*>We shoot right in the first period</);
    expect(html).not.toContain("this way");
  });

  it("says up or down on the upright rink", () => {
    expect(
      renderToStaticMarkup(<Ends side="left" tall ask={noop} />),
    ).toContain("We shoot down in the first period");
  });

  it("asks nothing of someone who cannot answer", () => {
    expect(renderToStaticMarkup(<Ends />)).toBe("");
  });

  it("takes no answer while another save runs", () => {
    const html = renderToStaticMarkup(
      <FilmSides value={{ busy: true }}>
        <Ends ask={noop} />
      </FilmSides>,
    );
    expect(html.match(/<button[^>]*disabled=""/g)).toHaveLength(2);
  });
});
