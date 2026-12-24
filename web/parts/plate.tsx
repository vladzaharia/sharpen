import { Avatar, Crest, JerseyDisc, Plate } from "../../packages/ui/src";
import type { Paint } from "../../packages/ui/src/paint";
import { paintProps } from "../../packages/ui/src/paint";
import type { States } from "./main";

const logo = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 40"><path fill="#17976a" d="M8 38 14 2h10l12 20 3-20h13l-6 36H36L24 18l-3 20z"/></svg>')}`;

const field = { padding: "18px", background: "var(--block)" };
const all = [
  { number: "8" },
  { number: "0" },
  { number: "1" },
  { number: "11" },
  { number: "17" },
  { number: "71" },
  { number: "47" },
  { number: "88" },
  { number: "99" },
  { number: "00" },
  { number: "BR" },
  { number: "GK" },
  { number: "100" },
  { number: null },
];
const row = (paint: Paint, quiet?: boolean) => {
  const { style, ...props } = paintProps(paint, quiet);
  return (
    <div className="actions" {...props} style={{ ...style, ...field }}>
      <Plate number="8" />
      <Plate number="19" letter="C" />
      <Plate number="4" letter="A" state="here" />
      <Plate number="7" state="here" />
      <Plate number="12" state="late" />
      <Plate number="31" state="out" />
      <Plate number="14" state="excused" />
      <Plate number="16" state="asked" />
      <Plate number="17" state="unmarked" />
      <Plate number="30" letter="G" state="unmarked" />
      <Plate state="open" position="LW" />
      <Plate state="open" position="G" />
      <Plate number="8" me />
    </div>
  );
};
const owls = { team: "#7fd6f7", second: "#0d2744" };

export const states: States = {
  Numbers: () => (
    <div className="actions">
      {all.map(({ number }) => (
        <Plate key={number} number={number} />
      ))}
    </div>
  ),
  Large: () => (
    <div className="actions">
      {["1", "7", "11", "14", "41", "BR"].map((number) => (
        <Plate key={number} number={number} size={92} />
      ))}
      <Plate number="19" letter="C" size={92} />
      <Plate number="11" letter="A" state="late" size={92} />
    </div>
  ),
  Small: () => (
    <div className="actions">
      {[20, 24, 32, 36, 44].map((size) => (
        <Plate key={size} number="19" letter="C" size={size} />
      ))}
    </div>
  ),
  "On the ground": () => (
    <div className="actions">{row("black").props.children}</div>
  ),
  "On accent": () => row("accent"),
  "On snow": () => row("snow"),
  "On steel": () => row("steel"),
  "On trouble": () => row("trouble"),
  "Quiet team": () => row(owls, true),
  "On a team": () => row(owls),
  "On its dark companion": () => row({ ...owls, deep: true }),
  "In a team's colors": () => (
    <div className="actions">
      <Plate number="14" team={owls} />
      <Plate number="14" team={{ ...owls, deep: true }} />
      <Plate number="9" team={{ team: "#ffffff", second: "#ffffff" }} />
      <Plate number="9" team={{ team: "#050505", second: "#111111" }} />
    </div>
  ),
  "On today's pages": () => (
    <div className="actions">
      <JerseyDisc number="7" />
      <JerseyDisc number="7" variant="me" rollCall="late" />
      <JerseyDisc number="7" rollCall="noShow" size={44} />
      <JerseyDisc variant="gap" />
      <JerseyDisc />
      <JerseyDisc number="55" size={92} />
    </div>
  ),
  "Without a number": () => (
    <div className="actions">
      <Avatar name="Shane Hollander" />
      <Avatar name="Wu" size={44} />
      <Avatar name="" />
      <Crest team={{ name: "Ice Owls" }} size={40} decorative />
      <Crest
        team={{ name: "Wolves", colour: "#ff6a33" }}
        size={40}
        decorative
      />
      <Crest team={{ name: "Barn Owls", colour: "#050505" }} decorative />
      <Crest
        team={{ name: "Northshore", logoUrl: logo }}
        size={40}
        decorative
      />
    </div>
  ),
};
