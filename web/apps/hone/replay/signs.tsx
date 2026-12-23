import {
  ArrowUpRight,
  ChevronsRight,
  CircleQuestionMark,
  Shield,
  Shuffle,
  Swords,
} from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import type { HighlightKind } from "../../../../src/team/coaching/replay-highlights";
import type { Jump } from "./timeline";

const drawn = (paths: ReactNode) => (
  <svg
    viewBox="0 0 24 24"
    width="24"
    height="24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    {paths}
  </svg>
);
const net = drawn(
  <path d="M3 21V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v15M9 4v13M15 4v13M3 10.5h18M3 17h18" />,
);
const puck = drawn(
  <>
    <ellipse cx="12" cy="9" rx="10" ry="4" />
    <path d="M2 9v6c0 2.2 4.5 4 10 4s10-1.8 10-4V9" />
  </>,
);
const stick = drawn(
  <path d="M20 2 11.6 17.6A4.5 4.5 0 0 1 7.6 20H4a2 2 0 0 1 0-4h3.1a1 1 0 0 0 .9-.5L15.5 2M17 20h4" />,
);
const mask = drawn(
  <path d="M12 2C7 2 4 5.6 4 10.5c0 3 .8 5.5 2.5 8L9 22h6l2.5-3.5c1.7-2.5 2.5-5 2.5-8C20 5.6 17 2 12 2ZM7.5 9.5h9M8 13.5h8M10 17.5h4" />,
);
const made: Record<HighlightKind, ReactElement> = {
  goal: net,
  save: mask,
  shot: stick,
  pass: <ArrowUpRight aria-hidden />,
  takeaway: puck,
  recovery: puck,
  block: <Shield aria-hidden />,
  deke: <Shuffle aria-hidden />,
  rush: <ChevronsRight aria-hidden />,
  contact: <Swords aria-hidden />,
};

/** What kind of thing happened, as a sign. */
export function eventSign(entry: Jump) {
  if (entry.goal) return net;
  if (entry.highlight) return made[entry.highlight.kind];
  if (entry.play || entry.moment) return <CircleQuestionMark aria-hidden />;
  return puck;
}
