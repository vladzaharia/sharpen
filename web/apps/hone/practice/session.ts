import type {
  IcePlan,
  IceSetup,
  PracticeChange,
  PracticePerson,
  PracticeState,
} from "../../../../src/team/coaching/practice-api";
import {
  type Activity,
  activity,
  drills,
  minimum,
  needsLane,
  netReq,
  previewDrill,
  ratingFor,
  smallArea,
  turnList,
} from "../../../../src/training/practice";
import { fitsSession, validSetup } from "../../../../src/training/summary";

export type PracticeProps = {
  state: PracticeState;
  staff: boolean;
  /** A change sent again under the same id is taken once. */
  send: (
    change: PracticeChange,
    id?: string,
    /** Takes a refusal's words, for a page that shows them itself. `trouble` is there
     * where no answer came at all. */
    says?: { failed?: (message: string, trouble?: string) => void },
  ) => Promise<boolean>;
  busy: boolean;
  start:
    | "onice"
    | "skate"
    | "sessions"
    | "library"
    | "basics"
    | "plan"
    | "log"
    | "shared"
    | number;
  onBack: () => void;
};

export type Editor = Pick<PracticeProps, "staff" | "state" | "send" | "busy">;
export type Draft = Extract<PracticeChange, { op: "edit" }>;
export type Group = Pick<IceSetup, "people" | "goalie">;
export type DrillChoice = { i: number; x: Activity };
export type Skate = Group & {
  drills: number[];
  participants: string[];
  shareId?: string;
};
export type OpenDrill = (choice: DrillChoice) => void;
export type PlanActions = {
  plan: Draft;
  toggle: (choice: DrillChoice) => void;
  open: OpenDrill;
  busy: boolean;
  /** No plan, however long, can take this drill as well. */
  full?: (drill: number) => boolean;
};

export function draftOf(
  plan: IcePlan | null,
  staff = false,
  net = false,
): Draft {
  const { people, goalie, minutes, basics, small } = plan ?? {
    people: staff ? 3 : 1,
    goalie: net,
    minutes: 30,
    basics: false,
    small: false,
  };
  return {
    op: "edit",
    setup: { people, goalie, minutes, basics, small },
    participants: plan?.participants.map((p) => p.id) ?? [],
    drills: plan?.drills ?? [],
  };
}

export function samePlan(a: Draft, b: Draft) {
  const same = <T>(x: T[], y: T[]) =>
    x.length === y.length && x.every((v, j) => v === y[j]);
  return (
    a.setup.people === b.setup.people &&
    a.setup.goalie === b.setup.goalie &&
    a.setup.minutes === b.setup.minutes &&
    a.setup.basics === b.setup.basics &&
    a.setup.small === b.setup.small &&
    same(a.participants, b.participants) &&
    same(a.drills, b.drills)
  );
}

export function duration(ids: number[]) {
  return ids.reduce((sum, i) => sum + (drills[i]?.minutes ?? 0), 0);
}

/** Minutes of every plan that no drill takes: warm-up, water and resets. */
export const WARM_UP = 4;

/** The ice time a plan takes, its warm-up with it. An empty one takes none. */
export function planned(ids: number[]) {
  return ids.length ? duration(ids) + WARM_UP : 0;
}

export function validTime(minutes: number) {
  return Number.isInteger(minutes) && minutes >= 5 && minutes <= 120;
}

export function issue(i: number, setup: IceSetup) {
  if (!drills[i]) return "Drill unavailable";
  if (!validSetup(i, setup.people, setup.goalie)) {
    if (setup.people < minimum(i)) return `Needs ${minimum(i)} people`;
    if (i === 6 && setup.goalie) return "Add a shooter";
    return drills[i].goalie ? "Needs a goalie" : "Skaters only";
  }
  if (setup.small && !setup.goalie && !smallArea(i))
    return netReq(i) ? "Needs a net" : "Needs more space";
  return fitsSession(i, setup) ? null : "Outside Basics";
}

export function canSave({ setup, drills: ids }: Draft) {
  return (
    validTime(setup.minutes) &&
    duration(ids) <= setup.minutes - WARM_UP &&
    ids.every((i) => fitsSession(i, setup))
  );
}

export function canBuild(setup: IceSetup) {
  return (
    validTime(setup.minutes) &&
    drills.some(
      (d, i) => d.minutes <= setup.minutes - WARM_UP && fitsSession(i, setup),
    )
  );
}

/** The minutes a plan needs to take this drill too, when it has too few. */
export function longer({ setup, drills: ids }: Draft, i: number) {
  const needs = planned([...ids, i]);
  return !ids.includes(i) && needs > setup.minutes ? needs : undefined;
}

// Keep earlier drills intact. If a new drill needs a different group or more time,
// review the adjusted session in the planner before saving any changes.
export function toggleDrill(
  plan: Draft,
  { i, x }: DrillChoice,
  first: boolean,
) {
  if (plan.drills.includes(i))
    return { ...plan, drills: plan.drills.filter((k) => k !== i) };
  const ids = [...plan.drills, i];
  const setup = { ...plan.setup };
  if (
    first ||
    !validSetup(i, setup.people, setup.goalie) ||
    activity(i, setup.people, setup.goalie).idKey !== x.idKey
  ) {
    setup.people = x.selectedCount;
    setup.goalie = x.selectedGoalie;
  }
  if (setup.small && !setup.goalie && !smallArea(i)) setup.small = false;
  if (setup.basics && !ratingFor(activity(i, setup.people, setup.goalie)).basic)
    setup.basics = false;
  setup.minutes = Math.min(120, Math.max(setup.minutes, planned(ids)));
  return {
    ...plan,
    drills: ids,
    setup,
    participants: plan.participants.slice(0, setup.people),
  };
}

export function preview(i: number, group?: Group) {
  return (
    (group && previewDrill(i, { count: group.people, net: group.goalie })) ||
    previewDrill(i)
  );
}

export function label(person: PracticePerson) {
  return person.number ? `${person.name} · #${person.number}` : person.name;
}

export function audience(
  plan: Draft,
  { self, roster }: PracticeState,
  staff: boolean,
) {
  if (
    !self ||
    !roster.some((p) => p.id === self.id) ||
    new Set(plan.participants).size !== plan.setup.people ||
    !plan.drills.length ||
    plan.participants.length !== plan.setup.people ||
    (!staff && !plan.participants.includes(self.id))
  )
    return [];
  const people = plan.participants.map((id) => roster.find((p) => p.id === id));
  if (!people.every((p) => p !== undefined)) return [];
  return people.filter((p) => p.id !== self.id);
}

export function roles(
  x: Activity,
  participants: string[],
  roster: PracticePerson[],
  offset: number,
) {
  const players = Array.from({ length: x.selectedCount }, (_, index) => {
    const person = roster.find((p) => p.id === participants[index]);
    const name =
      x.selectedGoalie && index === 0
        ? "Goalie"
        : `Skater ${index + 1 - Number(x.selectedGoalie)}`;
    return { index, label: person ? label(person) : name };
  });
  const goalie = x.selectedGoalie ? players.shift() : undefined;
  const turns = turnList(x, players, offset);
  const rotate = players.length > 1 && !x.parallel && x.roles.length > 0;
  return { goalie, turns, rotate };
}

/** The place of a letter among a group's people, the goalie first. */
export function slotOf(letter: string | undefined, x: Activity) {
  if (letter === "G") return 0;
  const at = Math.max(0, (letter ?? "A").charCodeAt(0) - 65);
  return Math.min(at + Number(x.selectedGoalie), x.selectedCount - 1);
}

export function longRoute(ids: number[], group: Group) {
  return (
    group.people - Number(group.goalie) > 1 &&
    ids.some((i) => needsLane(drills[i], i))
  );
}
