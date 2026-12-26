import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { pickSix } from "./figures";
import {
  AllFigures,
  AllFiguresSide,
  FilmNumbers,
  inSide,
} from "./film-numbers";

vi.mock("../../../shell/side", () => ({
  Task: ({ title }: { title: string }) => <aside>{title}</aside>,
}));

const row = (id: string, moments?: [number, number][]) => ({
  ...{ id, name: "Set at the faceoff", unit: "share" },
  ...{ value: 0.5, low: null, high: null, moments },
});

const shown = (moments?: [number, number][]) => ({
  id: "preview",
  key: undefined,
  stale: false,
  answer: { about: "team" as const, figures: [] },
  read: undefined,
  ...pickSix({ about: "team", figures: [row("ready", moments)] }),
});
const draw = (moments?: [number, number][]) =>
  renderToStaticMarkup(
    <FilmNumbers
      figures={{
        shown: shown(moments),
        narrowed: undefined,
        select: () => {},
        all: { open: false, set: () => {} },
      }}
    />,
  );

it("is nothing without numbers", () => {
  expect(
    renderToStaticMarkup(
      <FilmNumbers
        figures={{
          shown: undefined,
          narrowed: undefined,
          select: () => {},
          all: { open: false, set: () => {} },
        }}
      />,
    ),
  ).toBe("");
});

it("is a button only for a number with moments", () => {
  expect(draw([[1, 2]])).toContain('data-figure="ready"');
  expect(draw()).not.toContain("<button");
  expect(draw()).toContain("Team");
});

it("lists the rest as plain text without moments", () => {
  const html = renderToStaticMarkup(
    <AllFigures figures={shown().six} select={() => {}} />,
  );
  expect(html).toContain("Set at the faceoff");
  expect(html).not.toContain("<button");
});

it("lists the single figures ahead of the groups", () => {
  const of = (id: string, more = {}) => ({ ...row(id), name: id, ...more });
  const { rest } = pickSix({
    about: "player",
    figures: [
      ...["shift", "rest", "late", "still", "crowd", "sprints"].map((id) =>
        of(id),
      ),
      of("together", { unit: "seconds", value: 600, with: 9 }),
      ...[0.4, 0.3, 0.2, 0.1].map((value) =>
        of("pace", { value, bounds: [5, 10, 15] }),
      ),
      of("top"),
    ],
  });
  expect(inSide({ ...shown(), six: [], rest }).map(({ id }) => id)).toEqual([
    "top",
    "together",
    "pace",
  ]);
});

// It is drawn once for the page, so that what loads under the figures cannot close it.
it("opens all figures apart from the six", () => {
  const side = (open: boolean, rows = [row("ready"), row("lines")]) =>
    renderToStaticMarkup(
      <AllFiguresSide
        figures={{
          shown: {
            ...shown(),
            six: [],
            rest: pickSix({ about: "team", figures: rows }).six,
          },
          narrowed: undefined,
          select: () => {},
          all: { open, set: () => {} },
        }}
      />,
    );
  expect(side(true)).toContain("All figures");
  expect(side(false)).toBe("");
  expect(side(true, [])).toBe("");
});
