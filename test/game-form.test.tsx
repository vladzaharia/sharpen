import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AddGameForm, EditGameForm } from "../web/team/game-form";

const stubOrigin = vi.hoisted(() => {
  const install = () => {
    vi.stubGlobal("location", { origin: "https://sharpen.example" });
  };
  install();
  return install;
});
beforeEach(stubOrigin);

const named = (html: string) =>
  [...html.matchAll(/<input[^>]* name="(\w+)"/g)].map((found) => found[1]);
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
