import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  Scrimmage,
  ScrimmageHistory,
} from "../../../../src/team/coaching/scrimmage-types";
import { jerseyReview, jerseyTarget, LinkJersey } from "./link";

vi.mock("./link.css?url", () => ({ default: "/link.css" }));

const date = "2030-01-13";
const earlier = "2030-01-06";
const later = "2030-01-20";
const number = 12;
const first = { id: "first", name: "Skater A", number: "00" };
const second = { id: "second", name: "Skater B", number: "12" };
const linked = { number, personId: first.id };

function session(day: string, links: Scrimmage["links"] = []): Scrimmage {
  const startsAt = Date.parse(`${day}T17:05:00-08:00`) / 1000;
  return {
    date: day,
    startsAt,
    endsAt: startsAt + 600,
    rink: "",
    opponent: "",
    offensive: 0,
    goals: [],
    skaters: [number, 7].map((n) => ({
      number: n,
      role: "skater",
      url: "",
      seconds: 45,
      shifts: 1,
      longest: 45,
      goalsFor: 0,
      goalsAgainst: 0,
      partners: [],
      shiftStarts: [0],
      shiftSeconds: [45],
    })),
    links,
  };
}

function history(...sessions: Scrimmage[]): ScrimmageHistory {
  return { version: "first roster", roster: [first, second], sessions };
}
function target(h: ScrimmageHistory, at = date, n = number) {
  const result = jerseyTarget({ history: h, date: at, number: n });
  if (!result) throw Error("Missing staff picker");
  return result;
}

const render = (h: ScrimmageHistory, busy = false) =>
  renderToStaticMarkup(
    <LinkJersey
      history={h}
      date={date}
      number={number}
      busy={busy}
      write={vi.fn()}
    />,
  );
const confirmed = { player: first.id, dates: [date], confirmed: true };

describe("scrimmage jersey confirmation", () => {
  it("needs the staff projection and a reported number on that date", () => {
    const s = session(date, [linked]);
    const h = history(s);
    expect(
      render({ sessions: [{ ...s, myNumber: number, links: undefined }] }),
    ).toBe("");
    expect(render({ ...h, version: "" })).toBe("");
    expect(render({ ...h, roster: undefined })).toBe("");
    expect(render(history({ ...s, links: undefined }))).toBe("");
    expect(render(history({ ...s, skaters: [] }))).toBe("");
    expect(render(history(session(earlier)))).toBe("");
  });

  it("gives the compact button its number, hides unchosen names and disables unavailable actions", () => {
    const h = history(session(date));
    const html = render(h);
    expect(html).toContain('aria-label="Link player to #12"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).not.toMatch(/Skater|disabled|<select/);
    expect(render(h, true)).toMatch(/disabled.*>Link player/);
    expect(render({ ...h, roster: [] })).toContain("disabled");
    expect(render(history(session(date, [linked])))).toContain(
      'aria-label="Unlink Skater A from #12"',
    );
  });

  it("never assigns by roster number or without explicit confirmation", () => {
    const opened = target(
      history(session(later), session(date), session(earlier)),
    );
    expect(opened.choices[0]?.option).toBe("Skater A · #00");
    const review = (patch: Partial<typeof confirmed>) =>
      jerseyReview(opened, opened, { ...confirmed, ...patch });
    for (const patch of [
      { confirmed: false },
      { player: "" },
      { player: "unavailable" },
      { dates: [] },
      { dates: [date, date] },
      { dates: [date, "unlisted"] },
    ])
      expect(review(patch).body).toBeUndefined();
    expect(review({}).consequence).toBe(
      "Add #12’s shifts to Skater A’s history for 1 scrimmage",
    );
    expect(review({}).body?.dates).toEqual([date]);
    expect(review({}).options.map((d) => d.label)).toEqual([
      "Jan 13, 2030",
      "Jan 20, 2030",
      "Jan 6, 2030",
    ]);
    const multi = review({ dates: [date, earlier] });
    expect(multi.consequence).toContain("2 scrimmages");
    expect(multi.body).toEqual({
      action: "scrimmage-link",
      version: opened.version,
      number,
      person: first.id,
      dates: [date, earlier],
    });
  });

  it("refuses a second number, occupied dates and sessions missing this skater", () => {
    const other = { number: 7, personId: first.id };
    const occupied = target(history(session(date, [other])));
    expect(occupied.choices.map((p) => p.id)).toEqual([second.id]);
    expect(jerseyReview(occupied, occupied, confirmed).body).toBeUndefined();
    for (const alt of [
      session(earlier, [other]),
      session(earlier, [linked]),
      session(earlier, [{ number, personId: second.id }]),
      { ...session(earlier), skaters: [] },
      { ...session(earlier), links: undefined },
    ]) {
      const opened = target(history(session(date), alt));
      expect(
        jerseyReview(opened, opened, { ...confirmed, dates: [date, earlier] })
          .body,
      ).toBeUndefined();
    }
  });

  it("removes only this player from this number, including if no longer on the roster", () => {
    const h = history(
      session(later, [{ number, personId: second.id }]),
      session(date, [linked]),
      session(earlier, [linked]),
    );
    const opened = target(h);
    expect(
      jerseyReview(opened, opened, { ...confirmed, player: second.id }).body,
    ).toBeUndefined();
    const remove = { player: "", dates: [date, earlier], confirmed: true };
    const review = jerseyReview(opened, opened, remove);
    expect(review.consequence).toBe(
      "Remove #12’s shifts from Skater A’s history for 2 scrimmages",
    );
    expect(review.body).toEqual({
      action: "scrimmage-link",
      version: h.version,
      number,
      person: null,
      dates: remove.dates,
    });
    expect(
      jerseyReview(opened, opened, { ...remove, dates: [date, later] }).body,
    ).toBeUndefined();
    const retired = { ...h, roster: [] };
    expect(render(retired)).not.toMatch(/disabled|first|Skater A/);
    expect(
      jerseyReview(target(retired), target(retired), remove).body?.person,
    ).toBeNull();
  });

  it("keeps an identical refresh but refuses changed team versions, names, links, jersey or date", () => {
    const h = history(session(date), session(earlier));
    const opened = target(h);
    expect(
      jerseyReview(opened, target(structuredClone(h)), confirmed).body?.version,
    ).toBe(h.version);
    for (const current of [
      target({ ...h, version: "another team" }),
      target({ ...h, roster: [{ ...first, name: "Renamed" }, second] }),
      target(history(session(date, [linked]), session(earlier))),
      target(history(session(date), session(earlier, [linked]))),
      target(h, earlier),
      target(h, date, 7),
    ]) {
      expect(jerseyReview(opened, current, confirmed)).toMatchObject({
        stale: true,
        body: undefined,
      });
    }
  });
});

describe("optional sweater for a linked jersey", () => {
  const view = (colors: number[], color?: number) =>
    history(
      session(date, [{ ...linked, sweater: { colors, color } }]),
      session(earlier, [linked]),
    );
  const choice = { sweater: "9", player: "", dates: [date], confirmed: true };
  it("offers even one available color without an initial choice or confirmation", () => {
    const h = view([9]);
    const opened = target(h);
    expect(render(h)).toContain('aria-label="Choose sweater for #12"');
    expect(render(h)).toContain("Unlink Skater A");
    const review = jerseyReview(opened, opened, choice);
    expect(review.options).toEqual([
      { value: "9", label: "Blue", disabled: false },
    ]);
    expect(review.consequence).toContain("draft pairings");
    for (const patch of [
      { confirmed: false },
      { sweater: "" },
      { sweater: "clear" },
      { sweater: "4" },
      { sweater: "09" },
      { player: first.id },
      { dates: [earlier] },
      { dates: [date, earlier] },
    ])
      expect(
        jerseyReview(opened, opened, { ...choice, ...patch }).body,
      ).toBeUndefined();
    expect(review.body).toEqual({
      action: "scrimmage-link",
      version: h.version,
      number,
      person: first.id,
      dates: [date],
      confirmed: true,
      sweater: 9,
    });
  });
  it("clears only the selected sweater and can switch between two colors", () => {
    const h = view([4, 9], 9);
    const opened = target(h);
    expect(render(h)).toContain('aria-label="Sweater · Blue for #12"');
    const review = (sweater: string) =>
      jerseyReview(opened, opened, { ...choice, sweater });
    expect(review("9").body).toBeUndefined();
    expect(review("4").body?.sweater).toBe(4);
    expect(review("clear").body).toMatchObject({
      sweater: null,
      person: first.id,
      dates: [date],
    });
    expect(review("clear").consequence).toContain("Stop using");
    expect(
      jerseyReview(opened, opened, {
        ...choice,
        sweater: "clear",
        confirmed: false,
      }).body,
    ).toBeUndefined();
  });
  it("withholds unavailable choices and expires the form if a color, owner or grant changes", () => {
    const opened = target(view([4, 9]));
    const withheld = history(
      session(date, [{ ...linked, sweater: { colors: [9] }, withheld: true }]),
    );
    for (const h of [
      withheld,
      history(session(date)),
      history(session(date, [linked])),
      { ...view([9]), roster: [] },
    ])
      expect(render(h)).not.toContain("Choose sweater");
    for (const next of [
      view([9]),
      view([4, 9], 4),
      withheld,
      history(session(date, [{ ...linked, personId: second.id }])),
    ])
      expect(jerseyReview(opened, target(next), choice)).toMatchObject({
        stale: true,
        body: undefined,
      });
  });
});
