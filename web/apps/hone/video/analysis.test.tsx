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
    <div>
      {p.title}
      {p.children}
    </div>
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

it("says only the credits, never what is made from what", () => {
  const recording = { venue: "Harbor Ice", surface: "Rink 2" };
  const html = ask(
    [item("Puffins at Otters", { recording, feeds: [{}, {}] })],
    [game({ clips: 12 })],
  );
  expect(html).toContain(">6<");
  expect(html).not.toMatch(/Harbor Ice|upload|clip/);
});

it("asks for more clips only where every game was looked at before", () => {
  const own = (more = {}) => game({ level: "own", ...more });
  const games = [item("Puffins at Otters"), item("Herons at Otters")];
  const again = own({ upgrade: true });
  expect(ask(games, [again, again])).toContain("Review more clips?");
  expect(ask(games, [again, own()])).toContain("Start analysis?");
});

it("says for each of several games what it takes, or that it was asked for", () => {
  const html = ask(
    [item("Puffins at Otters"), item("Herons at Otters"), item("Owls")],
    [
      game({ upgrade: true, clips: 1, credits: 4 }),
      game({ clips: 8 }),
      game({ duplicate: true, clips: 0, credits: 0 }),
    ],
  );
  expect(html).toContain("Already requested");
  expect(html).not.toMatch(/clip/);
});

it("says before the order that long film may not finish, once for all games", () => {
  const items = [item("Puffins at Otters"), item("Herons at Otters")];
  const tight = game({ tight: true });
  expect(ask(items, [tight, tight]).match(/may not finish/g)).toHaveLength(1);
  expect(ask(items, [game(), game()])).not.toContain("may not finish");
});
