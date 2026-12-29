import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { HomeProps } from "../hub";
import { News } from "../hub/news";
import { After } from "../prep";

vi.mock("../hub/about", () => ({ About: () => null }));
vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));

const game = (id: string, kind: string, title: string) => ({
  id,
  kind,
  title,
  startsAt: 1_800_000_000,
  unit: [],
});
const text = (html: string) => html.replace(/<[^>]+>/g, " ");

it("leads a player to Game prep before any next event, and staff to a game", () => {
  const news = (kind: string, staff: boolean) =>
    text(
      renderToStaticMarkup(
        <News
          {...({
            data: {
              name: "Ice Owls",
              now: 1_799_900_000,
              next: game("n", kind, "Letterkenny"),
              practice: { position: "skater" },
            },
            staff,
            go: () => {},
          } as unknown as HomeProps)}
        />,
      ),
    );
  expect(news("practice", false)).toMatch(/Practice.*Game prep/s);
  expect(news("scrimmage", false)).toMatch(/Scrimmage.*Game prep/s);
  expect(news("game", false)).toMatch(/Letterkenny.*Game prep/s);
  expect(news("game", true)).toMatch(/Letterkenny.*Scouting/s);
  expect(news("practice", true)).not.toContain("Scouting");
});

it("opens the last game with its cues from Scouting", () => {
  const last = { ...game("l", "game", "Letterkenny"), score: [4, 2] };
  const after = (id: string) =>
    text(
      renderToStaticMarkup(
        <After
          surface={
            { data: { last }, open: () => {} } as unknown as Parameters<
              typeof After
            >[0]["surface"]
          }
          game={id}
        />,
      ),
    );
  expect(after("n")).toMatch(/Letterkenny.*4–2.*Reviews/s);
  // The page of that game does not lead to itself.
  expect(after("l")).not.toContain("Letterkenny");
});
