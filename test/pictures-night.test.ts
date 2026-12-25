import { describe, expect, it } from "vitest";
import { STUB_X, WHITE } from "../src/pictures/draw";
import {
  filled,
  hole,
  type Night,
  room,
  started,
  time,
} from "../src/pictures/faces/night";
import { drawPicture } from "../src/pictures/render";
import type { GameSpec } from "../src/pictures/spec";
import { CRESTS } from "./scenes/crests";

const game: Night = {
  us: { name: "Ice Owls", short: "IO", primary: "#14532d" },
  them: { name: "Northshore", short: "N", primary: "#7f1d1d" },
  day: "Thu",
  date: "17",
  month: "Dec",
  time: "10:30 PM",
  rink: "Rink 2",
};
const nets = (svg: string) =>
  [...svg.matchAll(/translate\((\d+) 140\) scale\(2\.4423\)/g)].map((found) =>
    Number(found[1]),
  );
const sweaters = (svg: string) => svg.match(/<clipPath id="sa">/g)?.length ?? 0;

describe("the faces of tonight", () => {
  it("puts only the word and the opponent's sign on the band of the time", () => {
    expect(sweaters(time({ ...game, kit: "dark" }, "Tonight"))).toBe(0);
    expect(sweaters(started({ ...game, kit: "dark" }, "Started"))).toBe(0);
    expect(sweaters(room({ ...game, room: "3" }, "Room 3"))).toBe(0);
  });

  it("draws a time of a game without another club", () => {
    const practice = { ...game, them: undefined, what: "Practice" };
    expect(time(practice, "Tonight")).not.toContain("undefined");
    expect(time(practice, "Tonight")).not.toBe(time(game, "Tonight"));
  });

  it("cuts the empty net through the ticket, clear of the stub", () => {
    const [rim, cut, ...rest] = nets(
      hole({ ...game, seat: "goalie" }, "No goalie"),
    );
    expect(rest).toEqual([]);
    expect(cut).toBe(rim);
    expect((rim as number) + (140 * 254) / 104).toBeLessThan(STUB_X);
  });

  it("hangs a dashed sweater for a missing skater, with the place he plays", () => {
    const short = hole({ ...game, seat: "skater" }, "1 short");
    expect(short).toContain("stroke-dasharray");
    expect(nets(short)).toEqual([]);
    expect(
      hole({ ...game, seat: "skater", place: "Defense" }, "1 short").length,
    ).toBeGreaterThan(short.length);
  });

  it("says the word it is given and You to the one person asked", () => {
    const asked = { ...game, asked: true, word: "Goalie wanted" };
    const goalie = hole({ ...asked, seat: "goalie" }, "Goalie wanted");
    const team = hole({ ...game, seat: "goalie" }, "No goalie");
    expect(goalie).toContain("stroke-dasharray");
    expect(team).not.toContain("stroke-dasharray");
    const skater = hole({ ...asked, seat: "skater" }, "Skater wanted");
    expect(skater).not.toBe(hole({ ...game, seat: "skater" }, "1 short"));
  });

  it("puts a goalie's sweater in front of the net, and a skater's alone", () => {
    const found = { ...game, who: "Remy", number: "30" };
    const goalie = filled({ ...found, seat: "goalie" }, "Remy is in");
    const skater = filled({ ...found, seat: "skater" }, "Remy is in");
    expect(nets(goalie)).toHaveLength(1);
    expect(nets(skater)).toEqual([]);
    expect([sweaters(goalie), sweaters(skater)]).toEqual([1, 1]);
  });

  it("keeps the net in sight on a club's colour that is close to its dark one", () => {
    const wine = { name: "Wolves", short: "W", primary: "#7a1f2b" };
    const svg = filled(
      { ...game, us: wine, seat: "goalie", who: "Remy" },
      "Remy is in",
    );
    expect(svg).toMatch(
      new RegExp(`scale\\(2\\.4423\\)" fill="none" stroke="${WHITE}"`),
    );
  });

  it("reads a room as the rink writes it and never makes one up", () => {
    const at = (name?: string) => room({ ...game, room: name }, "Room");
    expect(at("3")).toBe(at("Room 3"));
    expect(at("room 3")).toBe(at("Room 3"));
    expect(at("12")).not.toBe(at("1"));
    expect(at("North side")).not.toBe(at("Room 3"));
    expect(at(" ")).toBe(at());
    // A name we cannot write is not a rink that has not said.
    expect(at("\u5317")).not.toBe(at());
  });

  it("tears the ticket once the game started, and keeps the stub", () => {
    const whole = time({ ...game, word: "Started" }, "Started");
    const svg = started(game, "Started");
    expect(whole).not.toContain('id="off"');
    expect(svg).toContain('id="kept"');
    expect(svg).toContain('id="off"');
  });

  it(
    "draws every face within the size a message may carry",
    {
      timeout: 60_000,
    },
    async () => {
      const logo = (name: string) => ({
        name,
        short: "X",
        logo: { hash: name, from: "team" as const },
      });
      const names = ["ice-owls", "northshore"];
      const images = new Map(
        names.map((name) => [
          name,
          { href: `data:image/png;base64,${CRESTS[name]}`, w: 160, h: 160 },
        ]),
      );
      const data: GameSpec["data"] = {
        ...game,
        us: logo("ice-owls"),
        them: logo("northshore"),
        kit: "dark",
        who: "Maximilian-Joseph",
        number: "30",
        place: "Defense",
        room: "Locker room 12",
      };
      const all: [GameSpec["face"], "goalie" | "skater"][] = [
        ["time", "goalie"],
        ["hole", "goalie"],
        ["hole", "skater"],
        ["filled", "goalie"],
        ["filled", "skater"],
        ["room", "goalie"],
        ["started", "goalie"],
      ];
      for (const [face, seat] of all) {
        const { byteLength } = await drawPicture(
          { face, alt: "Ice Owls", data: { ...data, seat } },
          images,
        );
        expect(byteLength, `${face} ${seat}`).toBeGreaterThan(10_000);
        expect(byteLength, `${face} ${seat}`).toBeLessThan(115_000);
      }
    },
  );
});
