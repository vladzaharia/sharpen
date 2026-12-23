import type { ReactNode } from "react";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import "./paints.css";

/** Every paint a block can have, with light, dark and difficult teams. */
export const paints: [name: string, paint: Paint, quiet?: boolean][] = [
  ["Accent", "accent"],
  ["Snow", "snow"],
  ["Steel", "steel"],
  ["Black", "black"],
  ["Trouble", "trouble"],
  ["Warning", "warning"],
  ["Accent, quiet", "accent", true],
  ["Light team", { team: "#7fd6f7", second: "#12355f" }],
  ["Light team, deep", { team: "#7fd6f7", second: "#12355f", deep: true }],
  ["Two dark colours", { team: "#12355f", second: "#5b1a12" }],
  ["Two light colours", { team: "#f3d9a4", second: "#ffe08a" }],
  ["A middle tone", { team: "#6f7f8f", second: "#8a6d5c" }],
  ["Red without a second", { team: "#c8102e" }],
];

/** The same content on the ground and on every paint. */
export function OnPaints({ children }: { children: ReactNode }) {
  return (
    <div className="parts-paints">
      {paints.map(([name, paint, quiet]) => (
        <section
          key={name}
          className="parts-paints__field"
          {...paintProps(paint, quiet)}
        >
          <h3>{name}</h3>
          {children}
        </section>
      ))}
    </div>
  );
}
