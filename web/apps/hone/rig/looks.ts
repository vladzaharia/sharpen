export const finishes = {
  pro: "Pro",
  signature: "League",
  playbook: "Playbook",
  match: "Game",
  toon: "Cartoon",
  vintage: "Heritage",
  facets: "Low poly",
  ink: "Ink",
  cutaway: "Cutaway",
} as const;
export type Finish = keyof typeof finishes;

export function modelKey(finish: Finish, goalie = false, distant = false) {
  return (
    (goalie ? "goalie" : "skater") +
    (finish === "match" ? "" : `-${finish}`) +
    (distant ? "-far" : "")
  );
}
