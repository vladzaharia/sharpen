import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Refusal, SignInWay } from "../packages/ui/src/states";
import { OfficePane } from "../web/apps/office/parts/office-pane";
import { ApiError, STILL_SAVING } from "../web/client";

// A side is drawn in a portal, which static markup leaves out: only its foot is read here.
vi.mock("../web/shell/side", () => ({
  Task: ({ footer }: { footer?: React.ReactNode }) => <>{footer}</>,
}));

const Way = () => <a href="/signin">Sign in</a>;
const said = (node: React.ReactNode) =>
  renderToStaticMarkup(
    <SignInWay.Provider value={Way}>{node}</SignInWay.Provider>,
  );
const expired = new ApiError("Sign in again.", 401);

describe("a refused press", () => {
  it("offers Sign in for a session that ran out", () => {
    for (const words of [undefined, expired.message]) {
      const html = said(<Refusal error={expired}>{words}</Refusal>);
      expect(html).toContain("Session expired.");
      expect(html).toContain(">Sign in</a>");
    }
  });

  it("shows a later conflict in place of an old 401, and holds nothing", () => {
    const html = said(
      <Refusal error={expired}>Kim changed this event.</Refusal>,
    );
    expect(html).toContain("Kim changed this event.");
    expect(html).not.toContain("Session expired.");
    expect(html).not.toContain("Sign in");
  });

  it.each([
    [new ApiError("D1_ERROR: no such table", 500), "Sharpen is down"],
    [new TypeError("Failed to fetch"), "No signal"],
    [new ApiError("This game was cancelled.", 409), "This game was cancelled."],
  ])("never says the words of a broken server or browser", (error, words) => {
    for (const given of [undefined, error.message]) {
      const html = said(<Refusal error={error}>{given}</Refusal>);
      expect(html).toContain(words);
      if (words !== error.message) expect(html).not.toContain(error.message);
    }
  });
});

describe("a save that Sharpen itself has not finished", () => {
  const late = ({
    words = STILL_SAVING,
    status = 503,
    code = "still-saving",
    foreign = false,
  }) =>
    new ApiError(words, status, undefined, undefined, code, undefined, foreign);

  it("is said in the page's own sentence", () => {
    for (const given of [undefined, STILL_SAVING])
      expect(said(<Refusal error={late({})}>{given}</Refusal>)).toContain(
        STILL_SAVING,
      );
  });

  it.each([
    { status: 500 },
    { status: 502 },
    { code: "still-saving-too" },
    { code: "" },
    { foreign: true },
    { words: "D1_ERROR: no such table" },
  ])("stays silent where one thing differs: %o", (other) => {
    const error = late(other);
    const html = said(<Refusal error={error} />);
    expect(html).toContain("Sharpen is down");
    expect(html).not.toContain(error.message);
  });
});

describe("a pane of the Front Office", () => {
  const pane = (error: Error) =>
    said(
      <OfficePane title="Add game" onClose={() => {}} error={error}>
        {null}
      </OfficePane>,
    );

  it("leaves a field's words at the field", () => {
    expect(
      pane(new ApiError("Choose a date.", 400, undefined, "date")),
    ).not.toContain("Choose a date.");
  });

  it("leaves a question's words in the question", () => {
    // While its confirm is open a form hands its pane no error at all.
    const closed = said(
      <OfficePane title="Team" onClose={() => {}} error={null}>
        {null}
      </OfficePane>,
    );
    expect(closed).not.toContain('role="alert"');
    expect(pane(new ApiError("Keep one manager.", 409))).not.toContain(
      "Keep one manager.",
    );
  });

  it("still says that the session ran out", () => {
    expect(pane(expired)).toContain("Session expired.");
  });
});
