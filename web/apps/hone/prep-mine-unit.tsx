import type { CSSProperties } from "react";
import { Climb, Sweater } from "../../../packages/ui/src";
import { ICE } from "../../../packages/ui/src/ice";
import type { Mate } from "./prep-mine-words";

const first = (name: string) => name.trim().split(/\s+/)[0] ?? "";

/** My unit where it stands for a faceoff, the way it attacks. */
export function Unit({ mates, color }: { mates: Mate[]; color?: string }) {
  const colors = color ? { primary: color, secondary: "#ffffff" } : undefined;
  return (
    <section
      className="hone-prep-mine__unit"
      style={
        {
          "--sheet": ICE.sheet,
          "--on": ICE.ink,
          "--red": ICE.red,
          "--blue": ICE.blue,
        } as CSSProperties
      }
    >
      <Climb as="h2">My unit</Climb>
      <ul className="hone-prep-mine__mates" aria-label="My unit">
        {mates.map((p) => (
          <li
            key={`${p.spot}-${p.number}`}
            data-spot={p.spot}
            data-me={p.self || undefined}
          >
            <Sweater number={p.number} colors={colors} />
            <b>{p.self ? "You" : first(p.name)}</b>
            <small>{p.position}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}
