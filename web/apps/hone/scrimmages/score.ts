import {
  onIceJerseys,
  type Scrimmage,
} from "../../../../src/team/coaching/scrimmage-types";

export function scoring(session: Scrimmage) {
  let us = 0,
    them = 0;
  const goals = [...session.goals]
    .sort((a, b) => a.at - b.at)
    .map(({ forTeam, ...goal }) => {
      if (forTeam) us++;
      else them++;
      return {
        ...goal,
        onIce: onIceJerseys(session, goal.onIce),
        forTeam,
        title: `${us}–${them}`,
        detail: forTeam ? "For" : "Against",
      };
    });
  return { goals, score: `${us}–${them}` };
}
