import { useState } from "react";
import { Board, BoardSlot, Iced } from "../../packages/ui/src";
import type { States } from "./main";

const people = [
  ["7", "Dunlop"],
  ["24", "Hollander", "C"],
  ["69", "Shoresy"],
  ["18", "Moreau"],
  ["00", "Germaine"],
  ["3", "Dolo", "A"],
  ["6", "Gaffney", "G"],
  ["", "Maximiliana Vandenberghe"],
] as const;

function RollCall() {
  const [here, setHere] = useState(["7", "24"]);
  return (
    <div
      data-paint="snow"
      style={{ background: "var(--block)", color: "var(--ink)", padding: 16 }}
    >
      <Board
        label="Who is here"
        size="big"
        lines={[
          {
            places: people.map(([number, name, letter]) => ({
              id: number || name,
              name,
              number,
              letter,
              pressed: here.includes(number) || number === "69",
              state: number === "69" ? "late" : undefined,
              blocked: number === "00" ? "Germaine answered Out" : undefined,
            })),
          },
        ]}
        onPress={(id) =>
          setHere(
            here.includes(id) ? here.filter((n) => n !== id) : [...here, id],
          )
        }
      />
    </div>
  );
}

type At = Record<string, { name: string; number: string } | null>;
const goalieOnly = (at: At) => (from: string, to: string) =>
  (from === "G") !== (to === "G") && (to === "G" || at[to])
    ? "Only a goalie plays in goal"
    : undefined;
const places = {
  LW: "Left wing",
  C: "Center",
  RW: "Right wing",
  LD: "Left defense",
  RD: "Right defense",
  G: "Goal",
} as const;
type Position = keyof typeof places;

function Moving({ ice }: { ice?: boolean }) {
  const [at, setAt] = useState<At>({
    LW: { name: "Moreau", number: "18" },
    C: { name: "Germaine", number: "00" },
    RW: null,
    LD: { name: "Reed", number: "44" },
    RD: { name: "Conway", number: "96" },
    G: { name: "Goldberg", number: "33" },
    S1: { name: "Jonesy", number: "74" },
    S2: null,
  });
  const place = (id: string, name: string) => ({
    id,
    place: name,
    position: id.replace(/S\d/, "–"),
    name: at[id]?.name ?? null,
    number: at[id]?.number,
  });
  const onIce = Object.entries(places) as [Position, string][];
  const bench = [place("S1", "Spare 1"), place("S2", "Spare 2")];
  return (
    <div style={{ maxInlineSize: 480 }}>
      <Board
        label={ice ? "Lineup on the ice" : "Lineup"}
        refuse={goalieOnly(at)}
        onMove={(from, to) =>
          setAt({ ...at, [from]: at[to] ?? null, [to]: at[from] ?? null })
        }
        lines={
          ice
            ? undefined
            : [
                {
                  name: "Line 1",
                  places: onIce.map(([id, name]) => place(id, name)),
                },
                { name: "Spare", places: bench },
              ]
        }
      >
        {ice && (
          <>
            <div style={{ gridColumn: "1 / -1" }}>
              <Iced
                name="Line 1"
                colors={{ primary: "#12304f", secondary: "#7fd6f7" }}
                line={onIce.map(([id, name]) => ({
                  ...place(id, name),
                  position: id,
                }))}
              />
            </div>
            {bench.map((spare) => (
              <BoardSlot key={spare.id} {...spare} />
            ))}
          </>
        )}
      </Board>
    </div>
  );
}

export const states: States = {
  "Roll call": RollCall,
  Moving: () => <Moving />,
  "Moving on the ice": () => <Moving ice />,
  Nobody: () => (
    <Board
      label="Empty line"
      lines={[
        {
          places: [
            { id: "a", position: "LD", place: "Left defense", name: null },
            { id: "b", position: "RD", place: "Right defense", name: null },
          ],
        },
      ]}
    />
  ),
};
