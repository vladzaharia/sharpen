import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "./client";
import { Failure } from "./ui";

vi.mock("./onward", () => ({ Onward: () => <a href="/apps">Way on</a> }));

const shown = (status: number, retry?: () => void) =>
  renderToStaticMarkup(
    <Failure error={new ApiError("No.", status)} retry={retry} />,
  );

describe("the way on under a failure", () => {
  it("stands under a page that is not there", () => {
    expect(shown(404, () => {})).toContain("Way on");
  });

  it("leaves a refused save its retry", () => {
    const html = renderToStaticMarkup(
      <Failure
        error={new ApiError("No.", 403)}
        retry={() => {}}
        action={false}
      />,
    );
    expect(html).toContain("Try again");
    expect(html).not.toContain("Way on");
  });

  it("stays away from a refused save", () => {
    expect(shown(403)).not.toContain("Way on");
    expect(shown(404)).not.toContain("Way on");
  });
});
