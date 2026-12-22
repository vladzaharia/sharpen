import { useState } from "react";
import {
  Button,
  type Score,
  ScoreEntry,
  type ScoreTeam,
} from "../../packages/ui/src";
import type { States } from "./main";

const owls: ScoreTeam = {
  name: "Ice Owls",
  colour: "#7fd6f7",
  paint: { team: "#12355f", second: "#ffffff" },
};
const north: ScoreTeam = {
  name: "Northshore",
  colour: "#ffc83d",
  paint: { team: "#0f6a4a", second: "#ffffff" },
};

function Board({
  first = null,
  home = owls,
  away = north,
}: {
  first?: Score | null;
  home?: ScoreTeam;
  away?: ScoreTeam;
}) {
  const [score, setScore] = useState(first);
  const [saved, save] = useState(false);
  return (
    <div className="stack">
      <ScoreEntry
        home={home}
        away={away}
        value={score}
        onChange={setScore}
        readOnly={saved}
      />
      <Button
        variant="primary"
        size="big"
        wide
        disabled={!score}
        onClick={() => save(!saved)}
      >
        {saved ? "Correct" : "Save score"}
      </Button>
    </div>
  );
}

export const states: States = {
  Unlit: () => <Board />,
  Set: () => <Board first={{ home: 5, away: 3 }} />,
  "Two digits": () => <Board first={{ home: 11, away: 9 }} />,
  "Home won": () => (
    <ScoreEntry
      readOnly
      home={owls}
      away={north}
      value={{ home: 5, away: 3 }}
    />
  ),
  "Away won": () => (
    <ScoreEntry
      readOnly
      home={owls}
      away={north}
      value={{ home: 0, away: 4 }}
    />
  ),
  Tied: () => (
    <ScoreEntry
      readOnly
      home={owls}
      away={north}
      value={{ home: 2, away: 2 }}
    />
  ),
  "Long names, light and same colours": () => (
    <Board
      home={{
        name: "Thunderbirds Women’s Development Squad",
        paint: { team: "#f3d9a4", second: "#4a1610" },
      }}
      away={{ name: "Fog Hawks", paint: { team: "#f3d9a4" } }}
      first={{ home: 1, away: 0 }}
    />
  ),
};
