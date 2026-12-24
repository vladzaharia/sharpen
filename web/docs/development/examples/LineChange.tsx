import { Board, BoardSlot, Iced, type IcedPlace } from "@sharpen/ui";
import { useState } from "react";

const owls = { primary: "#12304f", secondary: "#7fd6f7" };
const names: Record<string, string> = {
  "00": "Germaine",
  18: "Moreau",
  33: "Goldberg",
  44: "Reed",
  74: "Jonesy",
  96: "Conway",
};
const ice = [
  { position: "LW", place: "Left wing" },
  { position: "C", place: "Center" },
  { position: "RW", place: "Right wing" },
  { position: "LD", place: "Left defense" },
  { position: "RD", place: "Right defense" },
  { position: "G", place: "Goal" },
] as const satisfies Omit<IcedPlace, "name">[];

export default function LineChange() {
  const [at, setAt] = useState<Record<string, string | null>>({
    LW: "18",
    C: "00",
    RW: null,
    LD: "44",
    RD: "96",
    G: "33",
    bench: "74",
  });
  const who = (id: string) => {
    const number = at[id] ?? null;
    return { id, number, name: number && (names[number] ?? null) };
  };
  return (
    <Board
      label="Line 2"
      refuse={(from, to) =>
        from === "G" || to === "G" ? "Only a goalie plays in goal" : undefined
      }
      onMove={(from, to) =>
        setAt({ ...at, [from]: at[to] ?? null, [to]: at[from] ?? null })
      }
    >
      <div className="stack" style={{ gridColumn: "1 / -1" }}>
        <Iced
          name="Line 2"
          colors={owls}
          line={ice.map((place) => ({ ...place, ...who(place.position) }))}
        />
        <BoardSlot place="Bench" position="–" {...who("bench")} />
      </div>
    </Board>
  );
}
