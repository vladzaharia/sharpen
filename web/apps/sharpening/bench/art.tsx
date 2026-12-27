import type { CSSProperties, ReactNode } from "react";
import { hollowLabel } from "../../../../src/hollows";

/** A hollow as it is said on the bench, with the sign for inches. */
export const inches = (id: string) => hollowLabel(id).replaceAll('"', "″");
/** The button that records a pair. Another hollow than the one asked for is named on it. */
export const sharpenedAt = (picked?: string, asked?: string | null) =>
  picked && picked !== asked ? `Sharpened at ${inches(picked)}` : "Sharpened";
export const isFire = (id: string) => id.startsWith("fire-");

/** How deep the arch of the blade is: a small radius cuts deep. */
function depthOf(id: string) {
  const [over = 1, under = 1] = (id.split("-")[1] ?? "1")
    .split("_")
    .map(Number);
  return Math.min(1, 0.5 / (over / under));
}
/** The end of the blade, 100 wide, at full depth, so that one radius can move into another. */
function arch(id: string) {
  const y = 72;
  if (isFire(id))
    return `M0 0C14 ${y} 18 ${y} 26 ${y}C42 ${y} 58 ${y} 74 ${y}C82 ${y} 86 ${y} 100 0`;
  return `M0 0Q50 ${2 * y} 100 0`;
}

/** Points along that arch, from one end to the other. */
function along(id: string, count: number) {
  const curves = isFire(id)
    ? [
        [0, 0, 14, 72, 18, 72, 26, 72],
        [26, 72, 42, 72, 58, 72, 74, 72],
        [74, 72, 82, 72, 86, 72, 100, 0],
      ]
    : [[0, 0, 100 / 3, 96, 200 / 3, 96, 100, 0]];
  return Array.from({ length: count }, (_, i) => {
    const t = (i / (count - 1)) * curves.length;
    const part = Math.min(Math.floor(t), curves.length - 1);
    const u = t - part;
    const v = 1 - u;
    const at = (axis: 0 | 1) => {
      const [a = 0, b = 0, c = 0, d = 0] = (curves[part] ?? []).filter(
        (_, place) => place % 2 === axis,
      );
      return v ** 3 * a + 3 * v ** 2 * u * b + 3 * v * u ** 2 * c + u ** 3 * d;
    };
    return { x: at(0), y: at(1) * depthOf(id) };
  });
}

/** Steel off the edge, once, as the wheel runs along it. */
const Sparks = ({ hollow }: { hollow: string }) => (
  <div className="grind-bench__sparks" aria-hidden="true">
    {along(hollow, 22).map(({ x, y }, i) => (
      <i
        key={x}
        style={
          {
            "--x": `${x}%`,
            "--y": `${y}%`,
            inlineSize: 14 + ((i * 17) % 34),
            animationDelay: `${x * 2}ms`,
            "--fly": `${-30 - ((i * 31) % 90)}px ${-60 - ((i * 43) % 120)}px`,
            "--fall": `${-70 - ((i * 31) % 110)}px ${-10 - ((i * 23) % 40)}px`,
            "--turn": `${-20 - i * 5}deg`,
            "--rest": `${-60 - i * 5}deg`,
          } as CSSProperties
        }
      />
    ))}
  </div>
);

/** The blade's edge and all the steel behind it, lying or upright. */
const Edge = ({ hollow, upright }: { hollow: string; upright?: boolean }) => {
  const edge = arch(hollow);
  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      data-upright={upright || undefined}
      aria-hidden="true"
    >
      <g transform={upright ? "matrix(0 1 1 0 0 0)" : undefined}>
        <g
          className="grind-bench__arch"
          style={{ transform: `scaleY(${depthOf(hollow)})` }}
        >
          <path className="grind-bench__blade" d={`${edge}V9000H0Z`} />
          <path className="grind-bench__edge" d={edge} />
          <path className="grind-bench__flash" d={edge} />
        </g>
      </g>
    </svg>
  );
};

/**
 * The skate blade seen from its end. Its arch is the hollow, and what is done
 * stands in it. Where the hollow has its place at the left, the blade is upright.
 */
export function Blade({
  hollow,
  struck,
  children,
}: {
  hollow: string;
  /** The pair on it has just been sharpened. */
  struck?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="grind-bench__steel">
      <Edge hollow={hollow} />
      <Edge hollow={hollow} upright />
      <div className="grind-bench__work">{children}</div>
      {struck && <Sparks hollow={hollow} />}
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
      className="grind-bench__skate-liner"
      d="M50 30 61 15Q83 10 105 17L108 34Z"
    />
    <path
      className="grind-bench__skate-tongue"
      d="M88 32 101 6Q104 1 110 3L119 6Q123 8 122 13L118 40 100 60Z"
    />
    <path
      className="grind-bench__skate-boot"
      d="M43 9Q50 6 55 11L62 27Q84 21 110 31L121 66Q128 85 150 92L174 96Q203 101 209 125 212 142 202 142H46Q36 142 37 130 38 110 45 91 51 72 44 50 38 30 43 9Z"
    />
    <path
      className="grind-bench__skate-cap"
      d="M160 93.7 174 96Q203 101 209 125 212 142 202 142H163Q149 117 160 93.7Z"
    />
    <path
      className="grind-bench__skate-panel"
      d="M45 91Q51 72 47 58 70 60 84 84 96 108 118 116 137 122 146 142H46Q36 142 37 130 38 110 45 91Z"
    />
    <path
      className="grind-bench__skate-trim"
      d="M61 27.5Q84 21 110 31L112.5 39Q86 29 63.5 35Z"
    />
    <path
      className="grind-bench__skate-stitch"
      d="M104 41Q112 78 154 101M56 98Q80 100 98 121 108 131 128 133"
    />
    <path
      className="grind-bench__skate-lace"
      d="M106 45 121 39M109.5 56 125 50M114.5 67 130 60.5M122 78 137 70.5M132 87.5 145 79"
    />
    <path
      className="grind-bench__skate-sole"
      d="M37.5 138H208.5Q209 150 199 151H48Q38 150 37.5 138Z"
    />
    <path
      className="grind-bench__skate-holder"
      fillRule="evenodd"
      d="M50 151H112Q111 160 116 165L121 169.5H141L146 165Q152 159 152 151H197Q198 161 189 167L185 178H56L52 168Q44 161 50 151Z"
    />
    <path
      className="grind-bench__skate-runner"
      d="M29 167Q34 177 48 177H190Q204 176 210 163L214.5 165.5Q213 189 188 189H50Q30 189 24.5 170Z"
    />
    <path
      className="grind-bench__skate-shine"
      d="M36 183Q42 187 50 187H188Q200 187 207 180"
    />
  </svg>
);

/** A grinding wheel split in two, for what would not load. */
export const BrokenWheel = () => (
  <svg className="grind-skate" viewBox="16 16 184 176" aria-hidden="true">
    <path className="grind-bench__wheel-floor" d="M20 184H196" />
    <path
      className="grind-bench__wheel-stone"
      d="M104 167.9A72 72 0 1 1 108 24.4L92 60 112 90 94 126Z"
    />
    <path className="grind-bench__wheel-grain" d="M95 40A56 56 0 0 0 95 152" />
    <g transform="translate(12 1) rotate(9 104 168)">
      <path
        className="grind-bench__wheel-stone"
        d="M108 24.4A72 72 0 0 1 104 167.9L94 126 112 90 92 60Z"
      />
      <path
        className="grind-bench__wheel-grain"
        d="M118 42A56 56 0 0 1 118 149"
      />
    </g>
    <circle className="grind-bench__wheel-flange" cx="88" cy="96" r="21" />
    <path className="grind-bench__wheel-nut" d="M80 88h16v16H80z" />
    <path
      className="grind-bench__wheel-stone"
      d="M110 182 117 170 126 182ZM131 182 136 176 143 182Z"
    />
  </svg>
);
