import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedMonth } from "../src/team/coaching/saver";

vi.hoisted(() => {
  vi.stubGlobal("location", {
    origin: "https://sharpen.example",
    hostname: "sharpen.example",
    href: "https://sharpen.example/",
    pathname: "/",
    search: "",
  });
});
vi.mock("../web/apps/office/states.css?url", () => ({
  default: "/states.css",
}));

import { RowList } from "../packages/ui/src";
import { SavedFilmRows } from "../web/apps/office/platform/saved-film";

const month = (over: Partial<SavedMonth> = {}): SavedMonth => ({
  month: "2027-01",
  saved: 0,
  failed: 0,
  minutes: 0,
  limit: 3600,
  last: null,
  unlisted: [],
  ...over,
});
const words = (value: SavedMonth) =>
  renderToStaticMarkup(
    <RowList label="Film">
      <SavedFilmRows month={value} />
    </RowList>,
  )
    .replace(/<[^>]+>/g, "|")
    .split("|")
    .filter(Boolean)
    .map((text) => text.replace(/\s/g, " "));
const at = (text: string) => Date.parse(text) / 1000;

describe("the line about saved film", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse("2027-01-13T12:00:00-08:00") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is one line while nothing is saved", () => {
    expect(words(month())).toEqual([
      "Film in January: 0 saved, 0 of 3,600 min",
    ]);
  });

  it("says what failed last and why, and which leagues are not on the list", () => {
    const last = {
      why: "short",
      start: at("2027-01-05T20:15:00-08:00"),
      first: at("2027-01-13T02:07:00-08:00"),
      last: at("2027-01-13T02:07:00-08:00"),
      times: 1,
    };
    const full = month({
      saved: 14,
      failed: 1,
      minutes: 1320,
      last,
      unlisted: ["Division 10A"],
    });
    expect(words(full)).toEqual([
      "Film in January: 14 saved, 1 failed, 1,320 of 3,600 min",
      "The film is too short · game Jan 5, 8:15 PM · seen today 2:07 AM",
      "Not on the list: Division 10A",
    ]);
    expect(
      words(month({ last: { ...last, why: "a_new_word", start: null } }))[1],
    ).toBe("Something went wrong · seen today 2:07 AM");
    for (const [why, said] of [
      ["not_saved", "Not saved"],
      ["clock", "LiveBarn’s times are off"],
      ["dropped", "Paid for, then lost"],
      ["died", "Saving broke off"],
      ["no_word", "Saving broke off"],
      ["processing_failed", "Saving broke off"],
      ["no_container", "Saving couldn’t start"],
    ] as const)
      expect(words(month({ last: { ...last, why, start: null } }))[1]).toBe(
        `${said} · seen today 2:07 AM`,
      );
  });
});
