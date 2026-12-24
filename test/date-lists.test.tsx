import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SessionBody,
  SessionTask,
} from "../web/apps/sharpening/bench/sessions";
import type { OtherSession } from "../web/apps/sharpening/jobs";
import { Dated } from "../web/apps/sharpening/plan";

vi.mock("../web/workspace", async (original) => ({
  ...(await original<object>()),
  useWorkspace: () => ({ guild: "g", scheduler: false }),
}));
vi.mock("../web/shell/side", () => ({
  Task: (props: { children?: ReactNode }) =>
    createElement("div", null, props.children),
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  Link: (props: { children?: ReactNode }) =>
    createElement("a", null, props.children),
  useSearch: () => ({}),
}));

const ZONE = "America/Los_Angeles";
const NOW = Date.parse("2026-12-10T12:00:00-08:00") / 1000;
const starts = ["2026-12-19", "2027-01-02", "2027-02-06"].map(
  (day) => Date.parse(`${day}T19:00:00-08:00`) / 1000,
);
const headings = (html: string) =>
  [...html.matchAll(/<h[34][^>]*>([^<]*)</g)].map((found) => found[1]);
const MONTHS = ["December", "January 2027", "February 2027"];
const sessions = starts.map(
  (startsAt, index) =>
    ({
      id: `s${index}`,
      description: "Skate",
      startsAt,
      booked: 1,
      capacity: 8,
    }) as unknown as OtherSession,
);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a list of dates further than a week away", () => {
  it("names the month of each date on the schedule's preview", () => {
    const html = renderToStaticMarkup(
      createElement(
        "ul",
        null,
        starts.map((at) =>
          createElement(Dated, { key: at, at, zone: ZONE } as never, "Skate"),
        ),
      ),
    );
    expect(
      [...html.matchAll(/<b>(\d+)<\/b>([^<]+)/g)].map(
        ([, day, month]) => `${month} ${day}`,
      ),
    ).toEqual(["Dec 19", "Jan 2", "Feb 6"]);
  });

  it("heads the bench's list by month", () => {
    const html = renderToStaticMarkup(
      createElement(SessionTask, {
        sessions,
        walkIn: false,
        zone: ZONE,
        onChoose: () => {},
        onNone: () => {},
        onClose: () => {},
      }),
    );
    expect(headings(html)).toEqual(MONTHS);
  });

  it("names the month and year of the one session", () => {
    const html = renderToStaticMarkup(
      createElement(SessionBody, {
        session: sessions[1] as OtherSession,
        zone: ZONE,
        onChoose: () => {},
      }),
    );
    expect(html).toContain("Sat Jan 2, 2027, 7:00");
  });
});
