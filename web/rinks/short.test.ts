import { expect, it } from "vitest";
import {
  eventRinkGuide,
  rinkGuideFor,
  scheduleRinkGuide,
} from "../../src/core/rink-guides";
import { fullRink, meetingWords, placeWords, shortRink } from "./short";

const ice = (id: string, rink: string, surface: string | null = null) =>
  shortRink(scheduleRinkGuide(id, surface), rink, surface);

it("says a rink once, with its sheet only where there are several", () => {
  expect(
    ice("kent-valley", "Kent Valley Ice Centre", "Kent Valley Ice Centre"),
  ).toBe("Kent Valley");
  expect(ice("snoking-snoqualmie", "Sno-King Snoqualmie", "Rink A")).toBe(
    "Sno-King Snoqualmie, Rink A",
  );
  expect(ice("kraken", "Kraken Community Iceplex", "Rink 2")).toBe(
    "Iceplex, Rink 2",
  );
  expect(ice("kraken", "Kraken Community Iceplex")).toBe("Iceplex");
});

it("tells the two sheets of Everett apart", () => {
  const rink = (name: string) => shortRink(rinkGuideFor(name), name);
  expect(rink("Everett Community Ice Rink Main Rink")).toBe("Everett, Main");
  expect(rink("Everett Community Ice Rink")).toBe("Everett, Community");
});

it("leaves a place it does not know as it is", () => {
  expect(shortRink(eventRinkGuide("Hockey Pub"), "Hockey Pub")).toBe(
    "Hockey Pub",
  );
  expect(ice("north", "Northgate Arena", "Northgate Arena")).toBe(
    "Northgate Arena",
  );
  expect(fullRink("Northgate Arena", "Rink 1")).toBe("Northgate Arena, Rink 1");
  expect(fullRink("Northgate Rink 12", "Rink 1")).toBe(
    "Northgate Rink 12, Rink 1",
  );
});

it("says a place in one form, however its schedule wrote it", () => {
  for (const [rink, sheet] of [
    ["Iceplex Rink 2"],
    ["Iceplex, Rink 2"],
    ["Kraken Community Iceplex", "Rink 2"],
    ["Iceplex", "Smartsheet"],
  ] as const)
    expect(placeWords(rink, sheet)).toBe("Iceplex, Rink 2");
  expect(placeWords("Iceplex")).toBe("Iceplex");
  expect(placeWords("Harbor Arena Rink 2")).toBe("Harbor Arena, Rink 2");
  expect(placeWords("Harbor Arena", "Rink 2")).toBe("Harbor Arena, Rink 2");
  expect(placeWords("Harbor Arena")).toBe("Harbor Arena");
});

it("shortens a meeting place only when it is a rink", () => {
  expect(meetingWords("Iceplex Rink 2")).toBe("Iceplex, Rink 2");
  expect(meetingWords("Kirkland Taproom")).toBe("Kirkland Taproom");
});
