import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { ConfirmDialog } from "../../../../packages/ui/src";
import { features } from "../../../../src/credits/catalog";
import { ReviewAnalysis } from "./analysis";
import type { Analysis } from "./review";

vi.mock("../cost-sheet.css?url", () => ({ default: "/cost-sheet.css" }));
vi.mock("../../../../packages/ui/src", async (load) => ({
  ...(await load<typeof import("../../../../packages/ui/src")>()),
  ConfirmDialog: (p: ComponentProps<typeof ConfirmDialog>) => (
    <div>{p.children}</div>
  ),
}));

const item = (title: string, more = {}) => ({
  title,
  request: { id: title, feeds: [], ...more },
});
const game = (more = {}) => ({
  level: "deep",
  credits: 6,
  clips: 3,
  duplicate: false,
  upgrade: false,
  ...more,
});
const ask = (items: object[], games: object[]) =>
  renderToStaticMarkup(
    <ReviewAnalysis
      analysis={
        { items, review: { payer: "team", games } } as unknown as Analysis
      }
      busy={false}
      close={vi.fn()}
      run={vi.fn()}
    />,
  );

it("names the chosen level beside one game", () => {
  expect(ask([item("Puffins at Otters")], [game()])).toContain(
    `Puffins at Otters · ${features.deep.name}`,
  );
});

it("says a second run only adds clips", () => {
  const html = ask([item("Puffins at Otters")], [game({ upgrade: true })]);
  expect(html).toContain("3 more clips");
  expect(html).not.toContain("Up to");
});

it("names the recording, the uploads and the clips of a first run", () => {
  const recording = { venue: "Harbor Ice", surface: "Rink 2" };
  expect(
    ask(
      [item("Puffins at Otters", { recording, feeds: [{}, {}] })],
      [game({ clips: 12 })],
    ),
  ).toContain("Harbor Ice · Rink 2 · 2 uploads · Up to 12 clips");
});

it("says it for each of several games, and not for one asked for before", () => {
  const html = ask(
    [item("Puffins at Otters"), item("Herons at Otters"), item("Owls")],
    [
      game({ upgrade: true, clips: 1 }),
      game({ clips: 8 }),
      game({ duplicate: true, clips: 0 }),
    ],
  );
  expect(html).toContain("1 more clip<");
  expect(html).toContain("Up to 8 clips");
  expect(html).toContain("Already requested");
  expect(html).not.toContain("0 clips");
});
