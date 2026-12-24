import {
  MANAGE_FILM,
  REVIEWS,
  TRAINING_LOG,
  WORKOUT_LOG,
} from "../../../src/copy";
import {
  clipSources,
  profiles,
} from "../../../src/team/coaching/practice-reads";
import type { Meaning } from "../../shell/meanings";
import type { HubData, Screen, Visit } from "./data";

export type Door = { name: string; sign: Meaning } & (
  | { go: [page: Screen, detail?: string] }
  | { visit: Visit }
  /** A page of the guides, which opens beside Hone. */
  | { doc: string }
);
export type Wing = {
  name: "Film" | "On the ice" | "In goal" | "Off the ice";
  doors: Door[];
};
type Maybe = Door | false | undefined | "" | 0;

/** The Captain's two desks. They stand open on the home. */
export const desk = (
  data: HubData,
  staff: boolean,
): Extract<Door, { go: unknown }>[] =>
  staff
    ? [
        {
          name: "Scouting",
          sign: "search",
          go: data.evidence?.scouts.length
            ? ["scouting"]
            : ["video", "scouting"],
        },
        { name: MANAGE_FILM, sign: "upload", go: ["video"] },
      ]
    : [];

/** Every other part of Hone this reader can open, in the order it is used. */
export function wings(data: HubData, staff: boolean, goalie: boolean): Wing[] {
  const plus = data.plus && data.hone;
  const { evidence, learning, practice, scrimmages } = data;
  const own = staff ? learning?.team : learning?.personal;
  const cards = learning?.cards ?? [];
  const card = cards.find(({ id }) => id === own?.id) ?? cards[0];
  const all: [Wing["name"], Maybe[]][] = [
    [
      "Film",
      plus
        ? [
            staff
              ? { name: "Team findings", sign: "findings", go: ["team"] }
              : { name: REVIEWS, sign: "findings", go: ["findings"] },
            !!data.replays?.length && {
              name: "Game replays",
              sign: "replays",
              go: ["replays"],
            },
            card && {
              name: staff ? "Game focus" : "My focus",
              sign: "focus",
              go: ["focus", card.id],
            },
            !staff &&
              !!learning?.team && {
                name: "Game focus",
                sign: "coaching",
                go: ["focus", "team"],
              },
            learning?.recap && {
              name: "Last game’s focus",
              sign: "past",
              go: ["focus", "recap"],
            },
            clipSources(data, staff).length > 0 && {
              name: "Reviewed clips",
              sign: "film",
              go: ["watch"],
            },
            !!scrimmages?.sessions.length && {
              name: "Scrimmages",
              sign: "people",
              go: ["scrimmages"],
            },
            !!scrimmages?.sessions.length && {
              name: "Scrimmage reviews",
              sign: "review",
              visit: {
                page: "findings",
                filters: { subject: "recordings" },
              },
            },
            { name: "Open ice", sign: "openIce", go: ["ice"] },
            !!data.next && {
              name: staff ? "Opponent brief" : "Game prep",
              sign: "brief",
              go: ["prep"],
            },
            staff && {
              name: "Player coaching",
              sign: "numbers",
              go: ["players"],
            },
            staff &&
              !!evidence?.matchups.length && {
                name: "Head to head",
                sign: "games",
                go: ["matchups"],
              },
            (staff || goalie) &&
              profiles(data, staff, true).length > 0 && {
                name: REVIEWS,
                sign: "findings",
                go: ["goalies", "findings"],
              },
            {
              name: "Hone+ guide",
              sign: "brief",
              doc: `/docs/hone+/${staff ? "captain" : "player"}`,
            },
          ]
        : [],
    ],
    [
      "On the ice",
      [
        { name: "Drills", sign: "drills", go: ["library"] },
        { name: "Sessions", sign: "sessions", go: ["sessions"] },
        { name: "Basics", sign: "basics", go: ["basics"] },
        {
          name: staff ? "Group plan" : "My plan",
          sign: "plan",
          go: ["plan"],
        },
        plus &&
          !staff && {
            name: "Skill plan",
            sign: "skills",
            go: ["development"],
          },
        practice.shared.length > 0 && {
          name: "Shared plans",
          sign: "shared",
          go: ["shared"],
        },
        !staff && { name: TRAINING_LOG, sign: "past", go: ["log"] },
        { name: "OnIce Training", sign: "openIce", go: ["onice"] },
      ],
    ],
    [
      "In goal",
      [
        { name: "Goalie drills", sign: "goalie", go: ["goalies", "library"] },
        { name: "First saves", sign: "basics", go: ["goalies", "basics"] },
      ],
    ],
    [
      "Off the ice",
      plus && !staff
        ? [
            { name: "Workouts", sign: "workouts", go: ["away"] },
            { name: "Exercises", sign: "exercises", go: ["away", "exercises"] },
            { name: "Workout plan", sign: "plan", go: ["away", "plan"] },
            { name: WORKOUT_LOG, sign: "past", go: ["away", "log"] },
          ]
        : [],
    ],
  ];
  return all.flatMap(([name, list]) => {
    const doors = list.filter((door): door is Door => !!door);
    return doors.length ? { name, doors } : [];
  });
}
