import { renderToStaticMarkup as draw } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Dated, Dates, dateChoice, datedReplay } from "./dates";

vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./row.css?url", () => ({ default: "/row.css" }));
vi.mock("./choice.css?url", () => ({ default: "/choice.css" }));

const at = (day: string) => Date.parse(`${day}T19:15:00-08:00`) / 1000;
const game: Dated = {
  id: "g",
  title: "Falcons",
  at: at("2026-12-09"),
  end: "Won 5–3",
};
const skate: Dated = {
  id: "s",
  title: "Scrimmage",
  session: "scrimmage",
  at: at("2026-12-13"),
};

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(at("2026-12-20") * 1000);
});

describe("dates", () => {
  it("has the newest first and narrows only two kinds", () => {
    const both = draw(
      <Dates label="Dates" rows={[game, skate]} onOpen={vi.fn()} />,
    );
    expect(both.indexOf("Sun Dec 13")).toBeLessThan(both.indexOf("Wed Dec 9"));
    expect(both).toContain("Scrimmages");
    const one = draw(<Dates label="Dates" rows={[game]} onOpen={vi.fn()} />);
    expect(one).not.toContain("Games");
    expect(one).toContain("Won 5–3");
  });

  it("states that there are none", () => {
    expect(draw(<Dates label="Dates" rows={[]} onOpen={vi.fn()} />)).toContain(
      "No dates yet",
    );
  });

  it("names a date in the line of the page", () => {
    expect(dateChoice(game).head).toBe("Wed Dec 9, Falcons");
    expect(dateChoice(skate).head).toBe("Sun Dec 13, scrimmage");
  });

  it("takes a replay as it is listed", () => {
    expect(
      datedReplay({
        game: "r",
        kind: "practice",
        startsAt: game.at,
        opponent: "",
      } as Parameters<typeof datedReplay>[0]),
    ).toMatchObject({ id: "r", at: game.at, session: "practice" });
  });
});
