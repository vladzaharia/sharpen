import { GlassWater, Shirt } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { DUTY_NAMES, jerseyName } from "../../../src/copy";
import { type Agenda, deviceKey, type Plan } from "../../../src/mobile/model";
import { namedDutySign } from "../../duty-sign";
import { GoalieMask, Skate, Stick } from "../calendar/signs";
import { clock } from "./timeline";

const Drawn = ({ children }: { children: ReactNode }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
    focusable="false"
  >
    {children}
  </svg>
);
const HELMET = (
  <Drawn>
    <path d="M3.5 15.5V13a8.5 8.5 0 0 1 17 0v1.5H12l-2 4.5H5.5a2 2 0 0 1-2-2zM12 14.5v5h7l1.5-5M12 17h8M9 5v5M14 5v4" />
  </Drawn>
);
const PADS = (
  <Drawn>
    <path d="M8.5 3 4.5 5 2 14h4v7h12v-7h4l-2.5-9-4-2c-1 2.5-6 2.5-7 0zM6 14V9.5M18 14V9.5M9.5 11.5h5M9.5 16h5" />
  </Drawn>
);
const LEG_PADS = (
  <Drawn>
    <path d="M4.5 2.5H10V16l1 5.5H3.5l1-5.5zM14 2.5h5.5V16l1 5.5H13l1-5.5zM4.5 8H10M4.5 13H10M14 8h5.5M14 13h5.5" />
  </Drawn>
);
const PANTS = (
  <Drawn>
    <path d="M5 3h14l1.5 12.5-6.5 1-2-6-2 6-6.5-1zM5 6.5h14M8.5 17v4.5M15.5 17v4.5" />
  </Drawn>
);

type Gear = {
  /** What is saved of it. A change here clears the ticks of everybody. */
  label: string;
  /** What the slat says. */
  words: string;
  sign: ReactElement;
};
export type BagItem = Gear & { id: string };

/** A duty of tonight among the facts. */
export const dutyFact = (duty: string) => ({
  sign: namedDutySign(duty),
  text: /^beer$/i.test(duty) ? "Beer is on you" : duty,
});

/** Whether the roster has this player in net for the game. */
export const inNet = (plan: Plan, agenda: Agenda) =>
  agenda.entries.find((e) => e.plan.id === plan.id)?.role === "goalie";

/** Kept with the ticks while this night's bag is the other one. */
export const otherBag = (plan: Plan) =>
  deviceKey(plan.id, plan.start, "other bag");

function gearOf(plan: Plan, agenda: Agenda, goalie: boolean): Gear[] {
  const entry = agenda.entries.find((e) => e.plan.id === plan.id);
  const booking = agenda.entries.find(
    (e) =>
      e.gameId === entry?.gameId &&
      !!e.gameId &&
      e.plan.kind === "sharpening" &&
      e.plan.confirmed &&
      !e.plan.cancelled,
  );
  const jersey = plan.jersey ? jerseyName(plan.jersey) : "Jersey";
  const drop = booking && clock(plan, booking.plan.start);
  return [
    {
      label: goalie ? "Goalie skates" : "Skates",
      words: "Skates",
      sign: <Skate />,
    },
    { label: jersey, words: jersey, sign: <Shirt aria-hidden /> },
    goalie
      ? {
          label: "Mask and throat guard",
          words: "Mask, throat guard",
          sign: <GoalieMask />,
        }
      : {
          label: "Helmet and gloves",
          words: "Helmet, gloves",
          sign: HELMET,
        },
    goalie
      ? {
          label: "Pads, blocker and catcher",
          words: "Pads, blocker, catcher",
          sign: LEG_PADS,
        }
      : {
          label: "Shoulder, elbow and shin pads",
          words: "Pads",
          sign: PADS,
        },
    {
      label: "Pants, socks and protection",
      words: "Pants, socks, protection",
      sign: PANTS,
    },
    {
      label: goalie ? "Goalie sticks" : "Sticks",
      words: "Sticks",
      sign: <Stick />,
    },
    {
      label: "Water and tape",
      words: "Water, tape",
      sign: <GlassWater aria-hidden />,
    },
    ...(plan.duties ?? []).map((duty) => ({
      label: duty,
      words: duty,
      sign: namedDutySign(duty),
    })),
    ...(drop
      ? [
          {
            label: `Drop off skates · ${drop}`,
            words: `Drop off skates, ${drop}`,
            sign: <Skate />,
          },
        ]
      : []),
  ];
}

/** The things that both bags hold, each by its key in the one and in the other. */
export const inBoth = (plan: Plan, agenda: Agenda, goalie: boolean) =>
  bagItems(plan, agenda, goalie).flatMap(({ id, words }) => {
    const twin = bagItems(plan, agenda, !goalie).find(
      (item) => item.words === words,
    );
    return twin && twin.id !== id ? [{ from: id, to: twin.id }] : [];
  });

/** What goes into the bag for this game, each with the key that its tick is saved under. */
export function bagItems(
  plan: Plan,
  agenda: Agenda,
  goalie = inNet(plan, agenda),
): BagItem[] {
  const gameId = agenda.entries.find((e) => e.plan.id === plan.id)?.gameId;
  const seen = new Set<string>();
  return gearOf(plan, agenda, goalie)
    .filter(({ label }) => !seen.has(label) && seen.add(label))
    .map((gear) => {
      const { label } = gear;
      // A handoff back to the same player is a new job. Keep the original
      // packing check for an uninterrupted assignment across upgrades.
      const task = plan.duties?.indexOf(label) ?? -1;
      const assignment = plan.dutyIds?.[task];
      const duty =
        assignment &&
        (Object.entries(DUTY_NAMES).find(([, name]) => name === label)?.[0] ??
          label);
      // Changing the jersey wording must not clear an existing check.
      const savedLabel =
        plan.jersey && label === jerseyName(plan.jersey)
          ? `Jersey · ${plan.jersey}`
          : label;
      const id =
        assignment &&
        duty &&
        gameId &&
        assignment !== deviceKey(agenda.scope, gameId, duty)
          ? deviceKey(plan.id, plan.start, label, assignment)
          : deviceKey(plan.id, plan.start, savedLabel);
      return { ...gear, id };
    });
}

export type Packed = Record<string, number>;
export const packedKey = (scope: string) => `packed.1.${scope}`;

// Store only opaque item keys. A new fixture, jersey or duty gets an unchecked box.
export function readPacked(key: string, now: number): Packed {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "{}");
    return Object.fromEntries(
      Object.entries(data).filter(
        ([id, end]) =>
          /^[a-f0-9]{32}$/.test(id) && typeof end === "number" && end > now,
      ),
    ) as Packed;
  } catch {
    return {};
  }
}
