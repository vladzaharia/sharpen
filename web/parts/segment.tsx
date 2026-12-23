import { useState } from "react";
import {
  Button,
  Clock,
  SegmentScore,
  SegmentTime,
  Versus,
} from "../../packages/ui/src";
import { type Paint, paintProps } from "../../packages/ui/src/paint";
import type { States } from "./main";

const on = (paint: Paint, quiet?: boolean) => {
  const { style, ...props } = paintProps(paint, quiet);
  return (
    <div
      className="actions"
      {...props}
      style={{
        ...style,
        padding: 18,
        background: "var(--block)",
        color: "var(--ink)",
        fontSize: "min(3.25rem, 14vi)",
      }}
    >
      <Clock time="9:30" suffix="PM" />
      <Clock time="12:08" suffix="AM" unlit />
      <Clock time={null} />
    </div>
  );
};
function Counting() {
  const [left, setLeft] = useState(601);
  return (
    <div className="actions">
      <span style={{ fontSize: "min(4.5rem, 20vi)" }}>
        <Clock
          time={`${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`}
          running
        />
      </span>
      <Button onClick={() => setLeft(Math.max(0, left - 1))}>One second</Button>
    </div>
  );
}

export const states: States = {
  Ground: () => (
    <div className="actions" style={{ fontSize: "min(3.25rem, 14vi)" }}>
      <Clock time="9:30" suffix="PM" />
      <Clock time="12:08" suffix="AM" unlit />
      <Clock time={null} />
    </div>
  ),
  "On accent": () => on("accent"),
  "On snow": () => on("snow"),
  "On a team": () => on({ team: "#7fd6f7", second: "#04182e" }),
  Quiet: () => on("accent", true),
  Trouble: () => on("trouble"),
  Small: () => (
    <span style={{ fontSize: "1.625rem" }}>
      <Clock time="11:40" suffix="AM" />
    </span>
  ),
  Counting,
  "On today's pages": () => (
    <div className="actions">
      <SegmentTime time="10:45" period="PM" size="compact" />
      <SegmentScore home={4} away={2} size="compact" />
    </div>
  ),
  "Two clubs": () => (
    <div className="stack">
      <Versus
        ours="home"
        home={{ name: "Ice Owls", colour: "#7fd6f7" }}
        away={{ name: "Northshore", colour: "#17976a" }}
      />
      <Versus
        home={{ name: "Ice Owls" }}
        away={{ name: "The Very Long Name of a Beer League Club" }}
      />
    </div>
  ),
};
