import type { CSSProperties, ReactNode } from "react";
import { Fill } from "../../packages/ui/src";
import type { States } from "./main";
import "./pages.css";

const Room = ({ tall, children }: { tall: string; children: ReactNode }) => (
  <div
    className="parts-pages__room"
    style={{ "--tall": tall } as CSSProperties}
  >
    <p>Above it</p>
    {children}
    <p>Below it</p>
  </div>
);
const drawing = (
  <svg viewBox="0 0 200 85" aria-label="The rink" role="img">
    <rect
      x="1"
      y="1"
      width="198"
      height="83"
      rx="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    />
    <path d="M100 1V84M70 1V84M130 1V84" stroke="currentColor" />
  </svg>
);
export const states: States = {
  "Takes the height that is left": () => (
    <Room tall="24rem">
      <Fill ratio={200 / 85}>{drawing}</Fill>
    </Room>
  ),
  "A small one": () => (
    <Room tall="14rem">
      <Fill ratio={200 / 85} small>
        {drawing}
      </Fill>
    </Room>
  ),
  "Steps aside": () => (
    <Room tall="14rem">
      <Fill ratio={200 / 85}>{drawing}</Fill>
    </Room>
  ),
};
