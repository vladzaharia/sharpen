import { Sweater, SweaterNumber } from "../../packages/ui/src";
import { ICE } from "../../packages/ui/src/ice";
import { type Paint, paintProps } from "../../packages/ui/src/paint";
import type { States } from "./main";

const logo = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 40"><path fill="#17976a" d="M8 38 14 2h10l12 20 3-20h13l-6 36H36L24 18l-3 20z"/></svg>')}`;

const pairs = [
  ["#12304f", "#7fd6f7"],
  ["#f1f6f8", "#12304f"],
  ["#0f6a4a", "#ffc94a"],
  ["#c23a2b", "#fbeed3"],
  ["#ff6a33", "#1c2127"],
  ["#ffd400", "#1a1a1a"],
  ["#ffffff", "#ffffff"],
  ["#050505", "#111111"],
  ["#0b0b0d", "#ff6a33"],
  ["#808080", "#7a7a7a"],
] as const;
const rack = (
  <>
    {pairs.map(([primary, secondary]) => (
      <Sweater
        key={primary}
        number={primary === "#0b0b0d" ? "1" : "19"}
        colors={{ primary, secondary }}
      />
    ))}
  </>
);
const on = (paint: Paint) => {
  const { style, ...props } = paintProps(paint);
  return (
    <div
      className="actions"
      {...props}
      style={{ ...style, padding: 18, background: "var(--block)" }}
    >
      {rack}
    </div>
  );
};
const owls = { primary: "#12304f", secondary: "#7fd6f7" };

export const states: States = {
  "On ice": () => (
    <div
      className="actions"
      style={{
        background: ICE.sheet,
        padding: 18,
        ["--ink" as "color"]: ICE.ink,
      }}
    >
      {rack}
    </div>
  ),
  "On the ground": () => <div className="actions">{rack}</div>,
  "On accent": () => on("accent"),
  "On snow": () => on("snow"),
  "On the same color": () => on({ team: "#12304f", second: "#7fd6f7" }),
  Numbers: () => (
    <div className="actions">
      {["0", "1", "7", "11", "17", "47", "88", "99", "100", "BR", null].map(
        (number) => (
          <Sweater key={number} number={number} colors={owls} />
        ),
      )}
    </div>
  ),
  Names: () => (
    <div className="actions">
      <Sweater number="18" name="Moreau" colors={owls} />
      <Sweater number="19" name="Vandenberghe" colors={owls} />
      <Sweater number={null} name="Hollander" colors={owls} />
    </div>
  ),
  Front: () => (
    <div className="actions">
      <Sweater
        side="front"
        letter="C"
        crest={{ name: "Ice Owls" }}
        colors={owls}
      />
      <Sweater
        side="front"
        letter="A"
        crest={{ name: "Wolves", logoUrl: logo }}
        colors={{ primary: "#ffffff", secondary: "#1c2127" }}
      />
      <Sweater side="front" />
    </div>
  ),
  "The number by itself": () => (
    <div className="actions">
      <SweaterNumber number="18" name="Moreau" colors={owls} />
      <SweaterNumber number="17" name="Vandenberghe" colors={owls} />
    </div>
  ),
};
