import {
  Beer,
  ClipboardList,
  Cookie,
  GlassWater,
  type LucideIcon,
  WashingMachine,
} from "lucide-react";
import type { ReactNode } from "react";

const DUTY_SIGNS: Record<string, LucideIcon> = {
  beer: Beer,
  water: GlassWater,
  snacks: Cookie,
  laundry: WashingMachine,
};
export const dutySign = (duty: string) => {
  if (duty === "pucks") return <Outline shape="puck" weight={2} />;
  if (duty === "scorekeeper") return <Outline shape="scoreboard" weight={2} />;
  const Sign = DUTY_SIGNS[duty] ?? ClipboardList;
  return <Sign aria-hidden />;
};

/** The spot at centre ice. */
export const Faceoff = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="8" />
    <path d="M9.5 4.4V1.8M14.5 4.4V1.8M9.5 22.2v-2.6M14.5 22.2v-2.6" />
    <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
  </svg>
);

const SHAPES = {
  locker: (
    <>
      <rect x="4" y="2" width="16" height="18" rx="2" />
      <path d="M12 2v18M7.5 6.5h1M15.5 6.5h1M9 12v2M15 12v2M7 20v2M17 20v2" />
    </>
  ),
  puck: (
    <>
      <ellipse cx="12" cy="9" rx="10" ry="4" />
      <path d="M2 9v6c0 2.2 4.5 4 10 4s10-1.8 10-4V9" />
    </>
  ),
  scoreboard: (
    <>
      <rect x="2" y="6" width="20" height="14.5" rx="2" />
      <path d="M7 6V3M17 6V3M6.4 11.2 8 10v6.6M12 11.4v.01M12 15.4v.01" />
      <rect x="15" y="10" width="3" height="6.6" rx="1.5" />
    </>
  ),
  resurfacer: (
    <>
      <path d="M4 17H3a1 1 0 0 1-1-1V8.5a2 2 0 0 1 2-2h8.5V17M9 17h5M12.5 11.5H20a2 2 0 0 1 2 2V21h-3v-4M16.5 11.5V8.2M14.8 5.5 17.5 8" />
      <circle cx="6.5" cy="17.5" r="2.5" />
      <circle cx="16.5" cy="17.5" r="2.5" />
    </>
  ),
  bench: (
    <path d="M3 4h18M3 9h18M2 14.5h20M5.5 4v10.5M18.5 4v10.5M5.5 14.5V21M18.5 14.5V21" />
  ),
} satisfies Record<string, ReactNode>;
export type Shape = keyof typeof SHAPES;

/** A thing from the rink in outline, as big as the room beside the words. */
export const Outline = ({
  shape,
  weight = 1.75,
}: {
  shape: Shape;
  weight?: number;
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={weight}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {SHAPES[shape]}
  </svg>
);
