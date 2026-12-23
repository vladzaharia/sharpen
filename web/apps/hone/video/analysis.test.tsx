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

it("names the chosen level beside one game", () => {
  const analysis = {
    items: [{ title: "Puffins at Otters", request: { id: "one" } }],
    review: {
      payer: "team",
      games: [{ level: "deep", credits: 6, duplicate: false }],
    },
  } as unknown as Analysis;
  expect(
    renderToStaticMarkup(
      <ReviewAnalysis
        analysis={analysis}
        busy={false}
        close={vi.fn()}
        run={vi.fn()}
      />,
    ),
  ).toContain(`Puffins at Otters · ${features.deep.name}`);
});
