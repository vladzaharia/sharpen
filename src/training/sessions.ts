import { peakRating } from "./platform";
import { catalogEntry, ratingFor, smallArea, variantId } from "./summary";

export function session(
  title: string,
  people: number,
  drills: number[],
  { goalie = false, basics = false } = {},
) {
  const work = drills.reduce((n, i) => n + catalogEntry(i).summary.minutes, 0);
  const setup = {
    people,
    goalie,
    small: drills.every(smallArea),
    basics,
    minutes: work + 4,
  };
  const rating = peakRating(
    drills.map((i) =>
      ratingFor({
        idKey: variantId(i, people, goalie) ?? `d${i}`,
      }),
    ),
  );
  return { title, setup, drills, work, rating };
}

// IDs are shared by Discord and app links. Append new sessions at the end.
export const quickSessions = [
  session("Stops and starts", 1, [16, 21, 23]),
  session("Puck control", 1, [8, 9, 10, 11]),
  session("Passing off the boards", 1, [12, 13, 14, 15]),
  session("Edges and gaps", 2, [19, 20, 25]),
  session("Give and go", 2, [2, 24, 0]),
  session("Corner escapes", 2, [3, 1, 34]),
  session("Breakouts", 3, [1, 4, 26]),
  session("Entries", 3, [0, 27, 36]),
  session("Defending the pass", 3, [32, 33, 39]),
  session("Goalie movement", 1, [28, 29, 7], { goalie: true }),
  session("Goalie and shooter", 2, [28, 30, 7], { goalie: true }),
  session("Goalie and two skaters", 3, [7, 29, 31], { goalie: true }),
  session("Basics at the boards", 1, [8, 12, 14], { basics: true }),
  session("Basics on skates", 1, [16, 17, 19], { basics: true }),
  session("Basics with a partner", 2, [14, 2, 32], { basics: true }),
  session("Basics for three", 3, [2, 34, 38], { basics: true }),
  session("Crease basics", 1, [40, 28, 41], { goalie: true, basics: true }),
  session("Angles and recoveries", 1, [29, 41, 42], { goalie: true }),
  session("First saves", 2, [29, 45, 44], { goalie: true, basics: true }),
  session("Tracking the rush", 2, [45, 47, 30], { goalie: true }),
  session("Behind the net", 3, [43, 46, 50], { goalie: true }),
  session("Second chances", 3, [48, 49, 51], { goalie: true }),
  session("Finding your net", 1, [52, 40, 53], { goalie: true, basics: true }),
  session("Angles on the move", 1, [29, 54, 55], { goalie: true }),
  session("Recover on your feet", 1, [53, 56, 42], { goalie: true }),
  session("Pass from either side", 1, [52, 43, 57], { goalie: true }),
  session("Read the blade", 2, [45, 58, 63], { goalie: true, basics: true }),
  session("Patient on the rush", 2, [58, 59, 47], { goalie: true }),
  session("Control the first touch", 2, [44, 60, 61], { goalie: true }),
  session("Tight angles", 2, [46, 62, 30], { goalie: true }),
  session("Move with the pass", 3, [65, 64, 67], { goalie: true }),
  session("Eyes through traffic", 3, [48, 66, 67], { goalie: true }),
  session("Second release", 3, [64, 68, 51], { goalie: true }),
  session("Break out from the corner", 3, [65, 50, 69], { goalie: true }),
];
