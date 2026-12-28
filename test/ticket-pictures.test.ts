import { expect, test } from "vitest";
import { press, ticket } from "../src/discord/parts";
import { besides, pictured } from "../src/pictures/attach";
import { board, duty, votes } from "../src/pictures/faces/board";
import { crest, sweaterBack } from "../src/pictures/faces/sweater";
import { movedManyMessage } from "../src/team/dm-messages";
import { quip } from "../src/team/ticket/final";

const us = {
  name: "Ice Owls",
  short: "OWL",
  primary: "#7fd6fa",
  secondary: "#1a3a57",
};
const face = { face: "sweater", alt: "A sweater", data: { us } } as never;

test("a picture goes over or beside the first line, and nothing else moves", () => {
  const message = {
    components: [
      { type: 10, content: "**Ice Owls: you have beer Thu**" },
      { type: 1, components: [] },
    ],
  } as never;
  expect(pictured(message, face).components?.map((part) => part.type)).toEqual([
    12, 10, 1,
  ]);
  expect(besides(message, face).components?.map((part) => part.type)).toEqual([
    9, 1,
  ]);
  expect(pictured(message, undefined)).toBe(message);
});

test("a picture's description is never longer than Discord takes", () => {
  const message = { components: [{ type: 10, content: "**Lines**" }] } as never;
  const long = { ...(face as object), alt: "Moreau, ".repeat(200) } as never;
  const shown = [
    pictured(message, long),
    besides(message, long),
    ticket({
      face: long,
      say: "Lines",
      buttons: [press("undo", "sharpen:undo")],
    }),
  ].map((one) => JSON.stringify(one.components));
  for (const parts of shown)
    expect(/"description":"([^"]*)"/.exec(parts)?.[1]).toHaveLength(1024);
});

test("the duty, the votes and the lines are drawn with an open place", () => {
  const when = { day: "Thu", date: "17", rink: "2" };
  expect(duty({ us, duty: "Beer", kit: "dark", ...when }, "Beer")).toContain(
    "<title>Beer</title>",
  );
  expect(
    votes({ us, answers: [{ word: "Pizza", votes: 1 }], total: 1 }, "Pizza"),
  ).not.toContain("NaN");
  expect(
    board(
      {
        us,
        kit: "dark",
        ...when,
        lines: [[{ who: "Moreau", number: "18" }, null, null]],
        pairs: [],
        goalie: null,
      },
      "Lines",
    ),
  ).not.toContain("NaN");
});

test("only the first win of a week gets its line, never a loss, a tie or a forfeit", () => {
  const line = (game: object, earlier = 0) =>
    quip(
      {
        storage: {
          sql: { exec: () => ({ toArray: () => Array(earlier).fill({}) }) },
        },
      } as never,
      {
        id: "g",
        team_id: "t",
        starts_at: 1_797_600_000,
        status: "final",
        goals_for: 4,
        goals_against: 2,
        ...game,
      } as never,
      "America/Los_Angeles",
    );
  expect(line({})).toBeTruthy();
  expect(line({}, 1)).toBeUndefined();
  expect(line({ goals_for: 1 })).toBeUndefined();
  expect(line({ goals_for: 2 })).toBeUndefined();
  expect(line({ status: "forfeit" })).toBeUndefined();
});

test("the sweater nobody wears yet carries its word, a club without a logo its letters", () => {
  expect(sweaterBack({ us, open: "MVP" }, "No MVP yet")).toContain(
    "stroke-dasharray",
  );
  expect(sweaterBack({ us, number: "18" }, "Sweater")).not.toContain(
    "stroke-dasharray",
  );
  expect(crest(us, "Ice Owls")).toContain("<title>Ice Owls</title>");
});

test("one club without a logo stands as letters, two would need two files", () => {
  const move = (id: string) =>
    ({
      game: {
        id,
        status: "scheduled",
        team_name: "Ice Owls",
        opponent: "Puddle Ducks",
        starts_at: 1_800_000_000,
        time_zone: "America/Los_Angeles",
      },
      was: 1_799_990_000,
      to: 1_800_000_000,
      crest: { face: "crest", alt: "Puddle Ducks", data: { them: us } },
    }) as never;
  const logo = {
    ...(move("one") as object),
    thumb: { url: "https://a.b/c.png", description: "Northshore" },
  } as never;
  expect(movedManyMessage("1", [logo, move("two")]).pictures).toHaveLength(1);
  expect(movedManyMessage("1", [move("one"), move("two")]).pictures).toBe(
    undefined,
  );
});

test("two moved games on one weekday are told apart on their buttons", () => {
  const labels = (...starts: number[]) => {
    const said = JSON.stringify(
      movedManyMessage(
        "1",
        starts.map(
          (starts_at, index) =>
            ({
              game: {
                id: `game-${index}`,
                status: "scheduled",
                team_name: "Ice Owls",
                opponent: "Northshore",
                starts_at,
                time_zone: "America/Los_Angeles",
              },
              was: starts_at - 86_400,
              to: starts_at,
              status: "in",
            }) as never,
        ),
      ),
    );
    return [...said.matchAll(/"label":"(Out [^"]+)"/g)].map(
      ([, label]) => label,
    );
  };
  const thursday = Date.UTC(2026, 11, 18, 3, 15) / 1000;
  const day = 86_400;
  expect(labels(thursday, thursday + 2 * day)).toEqual(["Out Thu", "Out Sat"]);
  expect(labels(thursday, thursday + 7 * day)).toEqual([
    "Out Thu 17",
    "Out Thu 24",
  ]);
  expect(labels(thursday, thursday + 7_200)).toEqual([
    "Out Thu 7:15 PM",
    "Out Thu 9:15 PM",
  ]);
});
