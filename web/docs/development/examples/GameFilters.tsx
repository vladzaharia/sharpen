import { Chips } from "@sharpen/ui";
import { useState } from "react";

const games = [
  { name: "Ice Owls vs Wolves", kind: "game" },
  { name: "Tuesday practice", kind: "practice" },
  { name: "Stick and puck", kind: "open" },
] as const;
type Kind = (typeof games)[number]["kind"];

export default function GameFilters() {
  const [kinds, setKinds] = useState<Kind[]>(["game", "practice"]);
  return (
    <div className="stack">
      <Chips
        label="Show"
        options={[
          { value: "game", label: "Games" },
          { value: "practice", label: "Practices" },
          { value: "open", label: "Open ice" },
        ]}
        value={kinds}
        onChange={setKinds}
      />
      <div className="stack" aria-live="polite">
        {games
          .filter((game) => !kinds.length || kinds.includes(game.kind))
          .map((game) => (
            <strong key={game.name}>{game.name}</strong>
          ))}
      </div>
    </div>
  );
}
