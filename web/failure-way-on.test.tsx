import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "./client";
import { Failed } from "./shell/failed";
import { Failure } from "./ui";

vi.mock("./workspace", () => ({
  signInUrl: (next: string) => `/signin?next=${next}`,
}));
vi.mock("./offline/signal", () => ({ useSignal: () => ({ on: true }) }));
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

describe("a page of which nothing could be read", () => {
  const page = (status: number) =>
    renderToStaticMarkup(
      <Failed
        scene="unread"
        what="your season"
        error={new ApiError("Not for you.", status)}
        retry={() => {}}
      />,
    );

  it("offers the way in to whoever is signed out, and a retry otherwise", () => {
    vi.stubGlobal("location", { pathname: "/next", search: "" });
    expect(page(401)).toContain('href="/signin?next=/next"');
    expect(page(401)).not.toContain("Try again");
    expect(page(403)).toContain("Not for you<");
    expect(page(403)).toContain("Try again");
    vi.unstubAllGlobals();
  });
});
