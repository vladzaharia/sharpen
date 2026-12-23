import {
  Activity,
  BookOpen,
  ChartNoAxesColumn,
  ClipboardList,
  Compass,
  Dumbbell,
  Eye,
  Film,
  GraduationCap,
  History,
  LayoutGrid,
  ListChecks,
  type LucideIcon,
  Route,
  Search,
  Share2,
  Shield,
  Star,
  Swords,
  Target,
  TrendingUp,
  Tv,
  Upload,
  Users,
} from "lucide-react";
import { MANAGE_FILM } from "../../../src/copy";
import {
  clipSources,
  profiles,
} from "../../../src/team/coaching/practice-reads";
import type { HubData, Screen, Visit } from "./data";

export type Door = { name: string; icon: LucideIcon } & (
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
          icon: Search,
          go: data.evidence?.scouts.length
            ? ["scouting"]
            : ["video", "scouting"],
        },
        { name: MANAGE_FILM, icon: Upload, go: ["video"] },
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
              ? { name: "Team findings", icon: Eye, go: ["team"] }
              : { name: "My review", icon: Eye, go: ["findings"] },
            !!data.replays?.length && {
              name: "Game replays",
              icon: Tv,
              go: ["replays"],
            },
            card && {
              name: staff ? "Game focus" : "My focus",
              icon: Target,
              go: ["focus", card.id],
            },
            !staff &&
              !!learning?.team && {
                name: "Game focus",
                icon: ClipboardList,
                go: ["focus", "team"],
              },
            learning?.recap && {
              name: "Last game’s focus",
              icon: History,
              go: ["focus", "recap"],
            },
            clipSources(data, staff).length > 0 && {
              name: "Reviewed clips",
              icon: Film,
              go: ["watch"],
            },
            !!scrimmages?.sessions.length && {
              name: "Scrimmages",
              icon: Users,
              go: ["scrimmages"],
            },
            !!scrimmages?.sessions.length && {
              name: "Scrimmage reviews",
              icon: Star,
              visit: {
                page: "findings",
                filters: { subject: "recordings" },
              },
            },
            { name: "Open ice", icon: Compass, go: ["ice"] },
            !!data.next && {
              name: staff ? "Opponent brief" : "Game prep",
              icon: BookOpen,
              go: ["prep"],
            },
            staff && {
              name: "Player coaching",
              icon: ChartNoAxesColumn,
              go: ["players"],
            },
            staff &&
              !!evidence?.matchups.length && {
                name: "Head to head",
                icon: Swords,
                go: ["matchups"],
              },
            (staff || goalie) &&
              profiles(data, staff, true).length > 0 && {
                name: "Goalie review",
                icon: Eye,
                go: ["goalies", "findings"],
              },
            {
              name: "Hone+ guide",
              icon: BookOpen,
              doc: `/docs/hone+/${staff ? "captain" : "player"}`,
            },
          ]
        : [],
    ],
    [
      "On the ice",
      [
        { name: "Drills", icon: Route, go: ["library"] },
        { name: "Sessions", icon: LayoutGrid, go: ["sessions"] },
        { name: "Basics", icon: GraduationCap, go: ["basics"] },
        {
          name: staff ? "Group plan" : "My plan",
          icon: ListChecks,
          go: ["plan"],
        },
        plus &&
          !staff && {
            name: "Skill plan",
            icon: TrendingUp,
            go: ["development"],
          },
        practice.shared.length > 0 && {
          name: "Shared plans",
          icon: Share2,
          go: ["shared"],
        },
        !staff && { name: "Training log", icon: History, go: ["log"] },
        { name: "OnIce Training", icon: Compass, go: ["onice"] },
      ],
    ],
    [
      "In goal",
      [
        { name: "Goalie drills", icon: Shield, go: ["goalies", "library"] },
        { name: "First saves", icon: GraduationCap, go: ["goalies", "basics"] },
      ],
    ],
    [
      "Off the ice",
      plus && !staff
        ? [
            { name: "Workouts", icon: Dumbbell, go: ["away"] },
            { name: "Exercises", icon: Activity, go: ["away", "exercises"] },
            { name: "Workout plan", icon: ListChecks, go: ["away", "plan"] },
            { name: "Workout log", icon: History, go: ["away", "log"] },
          ]
        : [],
    ],
  ];
  return all.flatMap(([name, list]) => {
    const doors = list.filter((door): door is Door => !!door);
    return doors.length ? { name, doors } : [];
  });
}
