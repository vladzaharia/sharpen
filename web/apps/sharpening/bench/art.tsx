import type { ReactNode } from "react";
import { hollowLabel } from "../../../../src/hollows";

/** A hollow as it is said on the bench, with the sign for inches. */
export const inches = (id: string) => hollowLabel(id).replaceAll('"', "″");
export const isFire = (id: string) => id.startsWith("fire-");

/** How deep the arch of the blade is: a small radius cuts deep. */
function depthOf(id: string) {
  const [over = 1, under = 1] = (id.split("-")[1] ?? "1")
    .split("_")
    .map(Number);
  return Math.min(1, 0.5 / (over / under));
}
/** The end of the blade, 100 wide, from its left edge to its right one. */
function arch(id: string) {
  const y = 72 * depthOf(id);
  if (isFire(id))
    return `M0 0C14 ${y} 18 ${y} 26 ${y}C42 ${y} 58 ${y} 74 ${y}C82 ${y} 86 ${y} 100 0`;
  // A true curve, in the three parts the flat one has, so that one can move into the other.
  const at = (x: number) => y * (1 - ((x - 50) / 50) ** 2);
  const slope = (x: number) => (-2 * y * (x - 50)) / 2500;
  const part = (from: number, to: number) => {
    const third = (to - from) / 3;
    const points = [
      [from + third, at(from) + slope(from) * third],
      [to - third, at(to) - slope(to) * third],
      [to, at(to)],
    ];
    return points.map((point) => point.map((n) => n.toFixed(2)).join(" "));
  };
  return `M0 0C${part(0, 26).join(" ")}C${part(26, 74).join(" ")}C${part(74, 100).join(" ")}`;
}

/** The skate blade seen from its end. Its arch is the hollow, and what is done stands in it. */
export function Blade({
  hollow,
  children,
}: {
  hollow: string;
  children: ReactNode;
}) {
  const edge = arch(hollow);
  return (
    <div className="grind-bench__steel">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path className="grind-bench__blade" d={`${edge}V2000H0Z`} />
        <path className="grind-bench__edge" d={edge} />
        <path className="grind-bench__flash" d={edge} pathLength={1} />
      </svg>
      <div className="grind-bench__work">{children}</div>
    </div>
  );
}

/** A skate from its side. */
export const Skate = ({ off }: { off?: boolean }) => (
  <svg
    className="grind-skate"
    viewBox="20 0 200 192"
    data-off={off || undefined}
    aria-hidden="true"
  >
    <path
      className="grind-skate__liner"
      d="M50 30 61 15Q83 10 105 17L108 34Z"
    />
    <path
      className="grind-skate__tongue"
      d="M88 32 101 6Q104 1 110 3L119 6Q123 8 122 13L118 40 100 60Z"
    />
    <path
      className="grind-skate__boot"
      d="M43 9Q50 6 55 11L62 27Q84 21 110 31L121 66Q128 85 150 92L174 96Q203 101 209 125 212 142 202 142H46Q36 142 37 130 38 110 45 91 51 72 44 50 38 30 43 9Z"
    />
    <path
      className="grind-skate__cap"
      d="M160 93.7 174 96Q203 101 209 125 212 142 202 142H163Q149 117 160 93.7Z"
    />
    <path
      className="grind-skate__panel"
      d="M45 91Q51 72 47 58 70 60 84 84 96 108 118 116 137 122 146 142H46Q36 142 37 130 38 110 45 91Z"
    />
    <path
      className="grind-skate__trim"
      d="M61 27.5Q84 21 110 31L112.5 39Q86 29 63.5 35Z"
    />
    <path
      className="grind-skate__stitch"
      d="M104 41Q112 78 154 101M56 98Q80 100 98 121 108 131 128 133"
    />
    <path
      className="grind-skate__lace"
      d="M106 45 121 39M109.5 56 125 50M114.5 67 130 60.5M122 78 137 70.5M132 87.5 145 79"
    />
    <path
      className="grind-skate__sole"
      d="M37.5 138H208.5Q209 150 199 151H48Q38 150 37.5 138Z"
    />
    <path
      className="grind-skate__holder"
      fillRule="evenodd"
      d="M50 151H112Q111 160 116 165L121 169.5H141L146 165Q152 159 152 151H197Q198 161 189 167L185 178H56L52 168Q44 161 50 151Z"
    />
    <path
      className="grind-skate__runner"
      d="M29 167Q34 177 48 177H190Q204 176 210 163L214.5 165.5Q213 189 188 189H50Q30 189 24.5 170Z"
    />
    <path
      className="grind-skate__shine"
      d="M36 183Q42 187 50 187H188Q200 187 207 180"
    />
  </svg>
);
