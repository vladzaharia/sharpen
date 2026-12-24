import { Iced, type IcedPlace, TacticalRink } from "../../packages/ui/src";
import type { States } from "./main";

const owls = { primary: "#12304f", secondary: "#7fd6f7" };
const line: IcedPlace[] = [
  { position: "LW", name: "Moreau", number: "18", me: true },
  { position: "C", name: "Germaine", number: "00" },
  { position: "RW", name: "Jonesy", number: "74" },
  { position: "LD", name: "Reed", number: "44" },
  { position: "RD", name: "Conway", number: "96" },
  { position: "G", name: "Goldberg", number: "33" },
];
const wide = { maxInlineSize: 480 };
const only = (...positions: string[]) =>
  line.filter(({ position }) => positions.includes(position));

export const states: States = {
  Line: () => (
    <div style={wide}>
      <Iced name="Line 2" line={line} colors={owls} />
    </div>
  ),
  "Under a slanted head": () => (
    <div style={{ ...wide, containerType: "inline-size" }}>
      <div
        data-paint="accent"
        style={{
          blockSize: 90,
          background: "var(--block)",
          color: "var(--ink)",
          padding: 16,
          clipPath:
            "polygon(0 0, 100% 0, 100% calc(100% - 100cqi * var(--tan)), 0 100%)",
        }}
      >
        Tonight
      </div>
      <div
        style={{
          padding: "14px var(--pad)",
          marginBlockStart: 5,
        }}
      >
        <Iced under name="Line 2" line={line} colors={owls} />
        <p>Arrive 9:00</p>
      </div>
    </div>
  ),
  "Late, asked and open": () => (
    <div style={wide}>
      <Iced
        name="Line 1"
        colors={owls}
        line={[
          { position: "LW", name: "Dunlop", number: "7" },
          {
            position: "C",
            name: "Hollander",
            number: "24",
            letter: "C",
            me: true,
          },
          {
            position: "RW",
            name: "Shoresy",
            number: "69",
            state: "late",
            note: "10 min late",
          },
          { position: "LD", name: null },
          {
            position: "RD",
            name: "Reilly",
            number: "68",
            state: "asked",
            colors: { primary: "#f3d9a4", secondary: "#a83024" },
          },
          { position: "G", name: null },
        ]}
      />
    </div>
  ),
  "Whole ice": () => (
    <div
      data-paint="snow"
      style={{ ...wide, background: "var(--block)", padding: 8 }}
    >
      <Iced
        boards
        label="Line 1"
        colors={owls}
        line={line.map((place) =>
          place.position === "G"
            ? { position: "G", name: null, onSelect: () => {} }
            : { ...place, onSelect: () => {} },
        )}
      />
    </div>
  ),
  "No goalie, one defender": () => (
    <div style={wide}>
      <Iced
        name="Line 3"
        line={only("LW", "C", "RW", "LD")}
        colors={{ primary: "#ffffff", secondary: "#ffffff" }}
      />
    </div>
  ),
  "Long names": () => (
    <div style={wide}>
      <Iced
        name="Second power play"
        colors={{ primary: "#050505", secondary: "#111111" }}
        line={line.map((place, index) => ({
          ...place,
          me: false,
          letter: index === 1 ? "A" : undefined,
          state: index === 2 ? "late" : undefined,
          name: ["Maximiliana Vandenberghe", "Christopherson", "Jean-Baptiste"][
            index % 3
          ] as string,
        }))}
      />
    </div>
  ),
  "On today's pages": () => (
    <TacticalRink
      label="Line 1"
      slots={[
        { position: "LW", name: "Hollander", number: "24", mine: true },
        { position: "C", name: null, onSelect: () => {} },
        {
          position: "RW",
          name: "Dunlop",
          number: "7",
          delay: "10 minutes late",
        },
        { position: "G", name: null },
      ]}
    />
  ),
};
