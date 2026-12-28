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
  const page = (status: number, words = "Not for you.") =>
    renderToStaticMarkup(
      <Failed
        scene="unread"
        what="your season"
        error={new ApiError(words, status)}
        retry={() => {}}
      />,
    );

  it("offers the way in to whoever is signed out, and a retry otherwise", () => {
    vi.stubGlobal("location", { pathname: "/next", search: "" });
    expect(page(401)).toContain('href="/signin?next=/next"');
    expect(page(401)).not.toContain("Try again");
    expect(page(500)).toContain("Try again");
    vi.unstubAllGlobals();
  });

  it("offers whoever may not see it the way on, under the server's own words", () => {
    const told = (html: string) => html.replace(/<[^>]*>/g, "");
    const short = page(403, "Hone+ is off for this team.");
    expect(short).toContain("Way on");
    expect(short).not.toContain("Try again");
    expect(told(short)).toContain("Hone+ is off for this team");
    expect(told(short)).not.toContain("Couldn’t load");
    const long = "Ask a manager of this server to let you see these games.";
    expect(told(page(403, long))).toContain("Couldn’t load your season");
    expect(told(page(403, long))).toContain(long.slice(0, -1));
  });

  it("asks again for a page that is only out of date", () => {
    expect(page(403, "This page is out of date.")).toContain("Try again");
  });
});
