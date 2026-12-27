import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, it } from "vitest";
import { editionAvailable, editionNames } from "../src/core/editions";
import {
  chosen,
  drawnDay,
  holidayOn,
  marked,
  soon,
  today,
  worn,
} from "../src/core/holidays";
import { holidayCookie, readHolidayMark, readWorn } from "../src/core/theme";
import { themeFiles } from "../src/core/theme-files";
import { pageLook } from "../src/shell/look";

// The calendar is tested with every theme there; which are, is a rule of its own
// in `special-themes.test.ts`.
for (const id of editionNames) themeFiles.add(id);

const date = (value: string) => Temporal.PlainDate.from(value);
const on = (value: string) => holidayOn(date(value))?.id;

// Every window's first and last day, in 2027.
const windows: [string, string, string][] = [
  ["winter-classic", "2027-01-03", "2027-01-16"],
  ["valentine", "2027-01-31", "2027-02-14"],
  ["all-star", "2027-02-05", "2027-02-07"],
  ["kraken", "2027-02-15", "2027-03-02"],
  ["patrick", "2027-03-03", "2027-03-17"],
  ["cup", "2027-05-01", "2027-05-31"],
  ["pride", "2027-06-01", "2027-06-30"],
  ["canada", "2027-07-01", "2027-07-01"],
  ["fourth", "2027-07-02", "2027-07-04"],
  ["halloween", "2027-10-03", "2027-10-31"],
  ["thanksgiving", "2027-10-09", "2027-10-11"],
  ["thanksgiving", "2027-11-04", "2027-11-25"],
  ["holidays", "2027-11-26", "2027-12-26"],
  ["new-year", "2027-12-27", "2028-01-02"],
];

describe("holiday windows", () => {
  it.each(windows)("%s runs from %s to %s", (id, a, b) => {
    for (const day of [a, b]) {
      expect(holidayOn(date(day))?.id).toBe(id);
      expect(holidayOn(date(day))?.first.toString()).toBe(a);
      expect(holidayOn(date(day))?.last.toString()).toBe(b);
    }
    expect(on(date(a).subtract({ days: 1 }).toString())).not.toBe(id);
    expect(on(date(b).add({ days: 1 }).toString())).not.toBe(id);
  });

  it("puts the shorter window over the longer one", () => {
    expect(on("2027-02-04")).toBe("valentine");
    expect(on("2027-02-05")).toBe("all-star");
    expect(on("2027-02-07")).toBe("all-star");
    expect(on("2027-02-08")).toBe("valentine");
    expect(on("2027-10-08")).toBe("halloween");
    expect(on("2027-10-09")).toBe("thanksgiving");
    expect(on("2027-10-11")).toBe("thanksgiving");
    expect(on("2027-10-12")).toBe("halloween");
  });

  it.each([
    [2026, "10-12", "11-26"],
    [2027, "10-11", "11-25"],
    [2028, "10-09", "11-23"],
    [2029, "10-08", "11-22"],
    [2030, "10-14", "11-28"],
  ])("computes both Thanksgivings of %i", (year, october, november) => {
    for (const day of [october, november]) {
      expect(holidayOn(date(`${year}-${day}`))?.id).toBe("thanksgiving");
      expect(holidayOn(date(`${year}-${day}`))?.last.toString()).toBe(
        `${year}-${day}`,
      );
    }
  });

  it("counts a leap year and a February that starts on a Friday", () => {
    expect(on("2028-02-29")).toBe("kraken");
    expect(on("2028-03-02")).toBe("kraken");
    expect(on("2030-01-31")).toBe("valentine");
    expect(on("2030-02-01")).toBe("all-star");
    expect(on("2030-02-03")).toBe("all-star");
    expect(on("2030-02-04")).toBe("valentine");
  });

  it("releases every edition by the first day of every window", () => {
    const seen = new Set<string>();
    for (
      let day = date("2027-01-03");
      day.year === 2027;
      day = day.add({ days: 1 })
    ) {
      const holiday = holidayOn(day);
      if (!holiday) continue;
      seen.add(holiday.id);
      const noon = holiday.first
        .toPlainDateTime({ hour: 12 })
        .toZonedDateTime("America/Los_Angeles").epochMilliseconds;
      expect(editionAvailable(holiday.id, noon)).toBe(true);
    }
    expect(editionNames.filter((id) => !seen.has(id))).toEqual([]);
  });

  it("turns the day at the person's own midnight", () => {
    const at = Temporal.Instant.from("2027-06-01T05:00:00Z").epochMilliseconds;
    expect(today("America/Toronto", at).toString()).toBe("2027-06-01");
    expect(today("America/Los_Angeles", at).toString()).toBe("2027-05-31");
    expect(today(undefined, at).toString()).toBe("2027-05-31");
    expect(today("Not/AZone", at).toString()).toBe("2027-05-31");
  });
});

const wear = (
  choice: Parameters<typeof worn>[0]["choice"],
  mark: string | null,
  day: string,
) => worn({ choice, mark, date: date(day) });

describe("what is worn", () => {
  it("puts the holiday over the choice and gives it back after", () => {
    expect(wear("lime", null, "2027-04-30")).toEqual({
      theme: "lime",
      scheme: "dark",
      tell: false,
    });
    expect(wear("lime", null, "2027-06-01")).toMatchObject({
      theme: "pride",
      day: "first",
      tell: true,
    });
    expect(wear("lime", "pride.20270601.seen", "2027-06-30")).toMatchObject({
      theme: "pride",
      day: "last",
      tell: true,
    });
    expect(wear("lime", "pride.20270601.last", "2027-06-30").tell).toBe(false);
    expect(wear("lime", "pride.20270601.seen", "2027-07-05").theme).toBe(
      "lime",
    );
    expect(wear("lime", null, "2027-06-15").day).toBeUndefined();
  });

  it("keeps a choice made during it, until the next year and the next holiday", () => {
    expect(wear("lime", "pride.20270601.off", "2027-06-10")).toEqual({
      theme: "lime",
      scheme: "dark",
      tell: false,
    });
    expect(wear("lime", "pride.20270601.off", "2027-07-02").theme).toBe(
      "fourth",
    );
    expect(wear("lime", "pride.20270601.off", "2028-06-10").theme).toBe(
      "pride",
    );
  });

  it("says nothing to somebody who chose that theme themselves", () => {
    expect(wear("pride", null, "2027-06-10")).toMatchObject({
      theme: "pride",
      tell: false,
    });
    expect(wear("kraken", null, "2027-06-10").theme).toBe("pride");
    expect(wear("kraken", null, "2027-07-10").theme).toBe("kraken");
  });

  it("gives a bright reader the bright field", () => {
    expect(wear("team-light", null, "2027-06-10").scheme).toBe("light");
    expect(wear("team-dark", null, "2027-06-10").scheme).toBe("dark");
    expect(wear("app", null, "2027-06-10").scheme).toBe("dark");
  });

  it("ignores a broken mark", () => {
    for (const mark of [
      "",
      "off",
      "pride.20270601",
      "pride.270601.off",
      "x.20270601.off",
    ])
      expect(wear("app", mark, "2027-06-10")).toMatchObject({
        theme: "pride",
        tell: true,
      });
    expect(
      readHolidayMark("sharpen_holiday=a.20270101.off; sharpen_holiday=b"),
    ).toBeNull();
  });

  it("records a choice without replacing the theme for the holiday's own", () => {
    const at = date("2027-06-10");
    expect(chosen({ theme: "lime", mark: null, date: at })).toEqual({
      theme: "lime",
      mark: "pride.20270601.off",
    });
    expect(chosen({ theme: "pride", mark: null, date: at })).toEqual({
      mark: "pride.20270601.seen",
    });
    expect(
      chosen({ theme: "pride", mark: null, date: date("2027-04-01") }),
    ).toEqual({ theme: "pride" });
  });

  it("keeps a longer window's off through a shorter one, and only its own", () => {
    // Valentine's is turned off, then All-Star Weekend comes and goes.
    const off = marked(null, date("2027-02-02"), "off");
    expect(wear("lime", off, "2027-02-05").theme).toBe("all-star");
    const seen = marked(off, date("2027-02-05"), "seen");
    expect(wear("lime", seen, "2027-02-06").theme).toBe("all-star");
    expect(wear("lime", seen, "2027-02-08").theme).toBe("lime");
    const both = marked(seen, date("2027-02-06"), "off");
    expect(wear("lime", both, "2027-02-07").theme).toBe("lime");
    expect(wear("lime", both, "2027-02-09").theme).toBe("lime");
  });

  it("brings the longer window back after a shorter one was turned off", () => {
    const seen = marked(null, date("2027-02-02"), "seen");
    const off = marked(seen, date("2027-02-05"), "off");
    expect(off).toBe("all-star.20270205.off~valentine.20270131.seen");
    expect(wear("lime", off, "2027-02-06").theme).toBe("lime");
    expect(wear("lime", off, "2027-02-08")).toMatchObject({
      theme: "valentine",
      tell: false,
    });
    // Windows that are over are dropped at the next write.
    expect(marked(off, date("2027-02-09"), "off")).toBe(
      "valentine.20270131.off",
    );
  });

  it("keeps an off on both sides of midnight between two holidays", () => {
    // The device is a day ahead of the network the page was drawn for.
    const off = marked(null, date("2026-12-26"), "off");
    const both = chosen({ theme: "pride", mark: off, date: date("2026-12-27") })
      .mark!;
    expect(wear("lime", both, "2026-12-26").theme).toBe("lime");
    expect(wear("lime", both, "2026-12-27").theme).toBe("lime");
    // And the other way round, once both were said.
    const again = marked(both, date("2026-12-26"), "off");
    expect(wear("lime", again, "2026-12-27").theme).toBe("lime");
    expect(marked(both, date("2026-12-28"), "off")).toBe(
      "new-year.20261227.off",
    );
  });

  it("tells one Thanksgiving of a year from the other", () => {
    const off = marked(null, date("2027-10-10"), "off");
    expect(wear("lime", off, "2027-10-11").theme).toBe("lime");
    expect(wear("lime", off, "2027-11-10").theme).toBe("thanksgiving");
  });

  it("is one cookie for the hosts, kept 400 days, naming nobody", () => {
    expect(
      holidayCookie("pride.20270601.off", new URL("https://me.sharpen.here/")),
    ).toBe(
      "sharpen_holiday=pride.20270601.off; Domain=sharpen.here; Path=/; Max-Age=34560000; Secure; SameSite=Lax",
    );
  });

  it("dresses the first page from the request", () => {
    const request = new Request("https://me.sharpen.here/", {
      headers: { Cookie: "sharpen_theme=team-light" },
      cf: { timezone: "America/Toronto" },
    });
    const look = readWorn(
      request,
      Temporal.Instant.from("2027-07-01T12:00:00Z").epochMilliseconds,
    );
    expect(pageLook("player", "loud", look).attributes).toMatchObject({
      "data-theme": "canada",
      "data-scheme": "dark",
      "data-worn": "canada",
      "data-worn-scheme": "light",
      "data-th-day": "first",
    });
  });
});

describe("two windows at once", () => {
  const own = "lime" as const;

  it("keeps the standing theme when the longer one is chosen", () => {
    const at = date("2027-02-05");
    const kept = chosen({ theme: "valentine", mark: null, date: at });
    expect(kept.theme).toBeUndefined();
    const mark = kept.mark ?? null;
    expect(worn({ choice: own, mark, date: at })).toMatchObject({
      theme: "valentine",
      tell: false,
    });
    // The longer one is still there after the shorter one, and only the person's after it.
    expect(wear(own, mark, "2027-02-08").theme).toBe("valentine");
    expect(wear(own, mark, "2027-02-15").theme).toBe("kraken");
  });

  it("puts the shorter one back, and takes both off for another theme", () => {
    const at = date("2027-10-10");
    const under = chosen({ theme: "halloween", mark: null, date: at }).mark!;
    expect(wear(own, under, "2027-10-10").theme).toBe("halloween");
    const back = chosen({ theme: "thanksgiving", mark: under, date: at }).mark!;
    expect(wear(own, back, "2027-10-10").theme).toBe("thanksgiving");
    const off = chosen({ theme: own, mark: under, date: at }).mark!;
    expect(wear(own, off, "2027-10-10").theme).toBe(own);
    expect(wear(own, off, "2027-11-26").theme).toBe("holidays");
  });
});

describe("what is about to come", () => {
  it("names every holiday within three days", () => {
    expect(soon(date("2027-06-29"))).toEqual(["canada", "fourth"]);
    expect(soon(date("2027-04-01"))).toEqual([]);
  });

  it("leaves out one without files", () => {
    themeFiles.delete("canada");
    expect(soon(date("2027-06-29"))).toEqual(["fourth"]);
    themeFiles.add("canada");
  });
});

describe("the day a page was drawn for", () => {
  const drawn = (
    device: string,
    theme: "lime" | "pride" | "halloween",
    edge?: "first",
  ) =>
    drawnDay({
      device: date(device),
      choice: "lime",
      mark: null,
      theme,
      day: edge,
    }).toString();

  it("takes the server's word where the two zones differ", () => {
    expect(drawn("2027-10-03", "lime")).toBe("2027-10-02");
    expect(drawn("2027-10-02", "halloween", "first")).toBe("2027-10-03");
    expect(drawn("2027-06-10", "pride")).toBe("2027-06-10");
    // A page from long ago says nothing about today.
    expect(drawn("2027-06-10", "lime")).toBe("2027-06-10");
  });
});
