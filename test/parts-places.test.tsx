import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Band,
  Empty,
  Failure,
  Fault,
  Group,
  Page,
  PageHeading,
  Panel,
  Pending,
} from "../packages/ui/src";

describe("places and states", () => {
  it("names a low band's page with h1 and leaves a full band's to its poster", () => {
    expect(html(<Band low paint="accent" name="Players" />)).toContain("<h1");
    expect(html(<Band paint="accent" name="Ice Owls" />)).not.toContain("<h1");
    expect(html(<PageHeading title="Reports" />)).toMatch(/<h1[^>]*>Reports</);
  });

  it("keeps a sign silent", () => {
    expect(
      html(<Band low paint="snow" sign={<svg />} name="Teams" />),
    ).toContain('aria-hidden="true"><svg');
  });

  it("paints only the tab of a low band, so its actions keep the page's ink", () => {
    const low = html(<Band low paint="accent" sign={<svg />} name="Teams" />);
    expect(low).not.toMatch(/<section[^>]*data-paint/);
    expect(low).toMatch(/<span[^>]*data-paint="accent"/);
    expect(html(<Band paint="accent" name="Teams" />)).toMatch(
      /<section[^>]*data-paint="accent"/,
    );
  });

  it("puts a group's fact and action after its name", () => {
    const markup = html(
      <Group
        name="Sessions"
        fact="3"
        action={<button type="button">All</button>}
      >
        rows
      </Group>,
    );
    expect(markup).toMatch(/<h2[^>]*>Sessions<.*>3<.*All.*rows/);
  });

  it("shows the empty sentence in place of a group's content", () => {
    const markup = html(
      <Group name="Sessions" heading="h3" none="No sessions">
        rows
      </Group>,
    );
    expect(markup).toContain("<h3");
    expect(markup).toContain("No sessions");
    expect(markup).not.toContain("rows");
  });

  it("draws a panel without a heading when it has no title", () => {
    expect(html(<Panel>rows</Panel>)).not.toContain("<header");
  });

  it("says that a page is loading", () => {
    const markup = html(<Pending page name="Calendar" />);
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain("Loading Calendar");
    expect(html(<Pending />)).toContain("Loading…");
  });

  it("says what failed, since when, and offers to retry", () => {
    const markup = html(
      <Failure
        error={new Error("Not loaded")}
        since="5:20 PM"
        retry={() => {}}
      />,
    );
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("Not loaded");
    expect(markup).toContain("Last updated 5:20 PM");
    expect(markup).toContain("Try again");
  });

  it("states an empty fact in one line", () => {
    const markup = html(<Empty>No games</Empty>);
    expect(markup).toContain('<div class="empty">');
    expect(markup).toContain("No games");
  });

  it("drops a fault's action once it is resolved", () => {
    const markup = html(
      <Fault
        name="Schedule"
        since="Wed"
        action="Try again"
        resolved="Up to date"
      />,
    );
    expect(markup).toContain("Up to date");
    expect(markup).not.toContain("Try again");
  });

  it("marks a wide page", () => {
    expect(html(<Page wide />)).toContain("data-wide");
  });
});
