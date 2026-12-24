import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tellsLine } from "../web/apps/office/told";
import { AddGameForm, EditGameForm } from "../web/team/game-form";

const stubOrigin = vi.hoisted(() => {
  const install = () => {
    vi.stubGlobal("location", { origin: "https://sharpen.example" });
  };
  install();
  return install;
});
beforeEach(stubOrigin);

/** The fields by name. The game type's radios carry a made-up one. */
const named = (html: string) =>
  [...html.matchAll(/<input[^>]* name="(\w+)"/g)]
    .filter(([input]) => !input.includes('type="radio"'))
    .map((found) => found[1]);
const shared = {
  timeZone: "America/Los_Angeles",
  error: null,
  pending: false,
  onSubmit: () => {},
};

describe("the game forms", () => {
  it("add a game with the fields it is edited with, in the same order", () => {
    const add = renderToStaticMarkup(
      <AddGameForm
        {...shared}
        id="add"
        teams={[{ id: "a", name: "Ice Owls", logo: null }]}
        chooseTeam={false}
        initialTeam="a"
      />,
    );
    const edit = renderToStaticMarkup(
      <EditGameForm
        {...shared}
        id="edit"
        game={{
          kind: "game",
          source: "manual",
          date: "2027-01-12",
          time: "20:30",
          rink: "",
          lockerRoom: "",
          dressMinutes: null,
          opponent: "Wolves",
          opponentIsTeam: false,
          minutes: 75,
        }}
      />,
    );
    expect(named(edit)).toEqual([
      "date",
      "time",
      "rink",
      "lockerRoom",
      "dressMinutes",
      "opponent",
      "minutes",
    ]);
    expect(named(add)).toEqual(named(edit));
  });
});

describe("who the office says a change tells", () => {
  it("names nobody for a game nobody has answered or a channel that is not set", () => {
    expect(tellsLine({ players: 0, channel: true }, true)).toBe(
      "Updates Who's in, no messages",
    );
    expect(tellsLine({ players: 0, channel: false }, true)).toBe(
      "Nobody is told",
    );
    expect(tellsLine({ players: 3, channel: false }, true)).toBe(
      "Tells 3 players who are in or maybe",
    );
  });
});
