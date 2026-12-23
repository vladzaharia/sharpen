import { Board, BoardSlot, Iced, type IcedPlace } from "@sharpen/ui";
import { useState } from "react";

const owls = { primary: "#12304f", secondary: "#7fd6f7" };
const names: Record<string, string> = {
  8: "Bo",
  9: "Rae",
  17: "Tay",
  27: "Lu",
  31: "Dee",
  55: "Gus",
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
    LW: "8",
    C: "9",
    RW: null,
    LD: "55",
    RD: "27",
    G: "31",
    bench: "17",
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
