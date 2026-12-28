import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Board,
  Clock,
  Crest,
  Iced,
  Plate,
  Sweater,
  SweaterNumber,
  Versus,
} from "../packages/ui/src";
import { sweaterName } from "../packages/ui/src/sweater-name";
import { plateName } from "../src/core/sweater";
import { sweaterBack } from "../src/pictures/faces/sweater";

const colors = { primary: "#12304f", secondary: "#7fd6f7" };

describe("the hockey parts", () => {
  it("keeps 0 and 00 apart and is silent beside words", () => {
    expect(html(<Plate number="0" />)).toContain(">0</text>");
    expect(html(<Plate number="00" />)).toContain(">00</text>");
    expect(html(<Plate number="7" />)).toContain('aria-hidden="true"');
    expect(html(<Plate number="7" label="Sam, 7" />)).toMatch(
      /role="img" aria-label="Sam, 7"/,
    );
  });
  it("writes letters on a sweater that has no numeral for them", () => {
    expect(html(<Sweater number="BR" colors={colors} />)).toContain(
      ">BR</text>",
    );
    expect(html(<Sweater number="8" colors={colors} />)).not.toContain("<text");
  });
  it("writes the surname on every sweater", () => {
    expect(sweaterName(" Sam  Ortiz ")).toBe("Ortiz");
    expect(sweaterName("Moreau")).toBe("Moreau");
    expect(sweaterName("Ada van der Berg")).toBe("Berg");
    expect(sweaterName("Sam Ortiz Jr.")).toBe("Ortiz");
    expect(sweaterName("")).toBe("");
    for (const drawn of [
      <Sweater key="s" number="8" name="Sam Ortiz" colors={colors} />,
      <SweaterNumber key="n" number="8" name="Sam Ortiz" colors={colors} />,
    ])
      expect(html(drawn)).toContain(">ORTIZ</text>");
    const us = { name: "Ice Owls", short: "IO", primary: "#12304f" };
    const back = (who: string) => sweaterBack({ us, who, number: "8" }, "Back");
    expect(back("Sam Ortiz")).toBe(back("Ortiz"));
    expect(back("Sam Ortiz")).not.toBe(back("Sam"));
    expect(plateName("Sam Ortiz")).toBe("ORTIZ");
    expect(plateName("Maximilian Featherstonehaugh")).toBe("MF");
  });
  it("shows a logo without a frame and letters only without a logo", () => {
    const team = { name: "Ice Owls", logoUrl: "/owl.svg" };
    expect(html(<Crest team={team} />)).not.toContain("<svg");
    expect(html(<Crest team={{ name: "Ice Owls" }} />)).toContain(">IO<");
  });
  it("says the time once", () => {
    const clock = html(<Clock time="9:30" suffix="PM" unlit />);
    expect(clock).toContain('aria-label="9:30 PM"');
    expect(clock.replace(/<[^>]+>/g, "")).toBe("9:30 PM");
    expect(html(<Clock time="1:05" running />)).toMatch(
      /role="timer" aria-label="1 minute 5 seconds"/,
    );
    const none = html(<Clock time={null} label="No start time" />);
    expect(none).toContain('aria-label="No start time"');
    expect(none.replace(/<[^>]+>/g, "")).toBe("");
  });
  it("draws only the places of the line, each in words", () => {
    const line = html(
      <Iced
        name="Line 3"
        colors={colors}
        line={[
          { position: "LD", name: "Gus", number: "55", state: "late" },
          { position: "C", name: null },
          { position: "LW", name: "Kim", number: "19", letter: "C", me: true },
        ]}
      />,
    );
    expect(
      [...line.matchAll(/role="img" aria-label="([^"]+)/g)].map(
        ([, text]) => text,
      ),
    ).toEqual([
      "Left wing, Kim, 19, you, captain",
      "Center, open",
      "Left defense, Gus, 55, late",
    ]);
    expect(line).not.toContain("<button");
    expect(html(<Iced line={[]} colors={colors} />)).toBe("");
  });
  it("names every place of a board and keeps one that is blocked", () => {
    const board = html(
      <Board
        label="Who is here"
        lines={[
          {
            places: [
              { id: "7", name: "Sam", number: "7", pressed: true },
              {
                id: "9",
                name: "Rae",
                number: "9",
                pressed: false,
                blocked: "Out",
              },
              { id: "g", place: "Goal", name: null },
            ],
          },
        ]}
      />,
    );
    expect(board).toContain('aria-label="Who is here"');
    expect(board).toMatch(/aria-pressed="true"[^>]*aria-label="Sam, 7"/);
    expect(board).toMatch(/aria-disabled="true"[^>]*aria-label="Rae, 9"/);
    expect(board).not.toContain(" disabled");
    expect(board).toContain('aria-label="Goal, open"');
  });
  it("writes the other club", () => {
    const [home, away] = [{ name: "Ice Owls" }, { name: "Wolves" }];
    const words = (ours?: "home" | "away") =>
      html(<Versus home={home} away={away} ours={ours} />)
        .replace(/<svg[\s\S]*?<\/svg>/g, "")
        .replace(/<[^>]+>/g, "");
    expect(words("home")).toBe("vs Wolves");
    expect(words("away")).toBe("at Ice Owls");
    expect(words()).toBe("Ice Owls vs Wolves");
  });
});
