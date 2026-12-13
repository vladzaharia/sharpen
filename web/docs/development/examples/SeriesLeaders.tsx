import {
  ListRow,
  Reveal,
  RowList,
  Stack,
  Switch,
  useReducedMotion,
} from "@sharpen/ui";
import { useState } from "react";

const leaders = [
  { name: "Avery Quinn", club: "Foxes", points: 28 },
  { name: "Casey Reid", club: "Bears", points: 24 },
  { name: "Riley Lane", club: "North", points: 21 },
];
const cells = { badge: true };

export default function SeriesLeaders() {
  const [repeat, setRepeat] = useState(false);
  const reduced = useReducedMotion();
  return (
    <Stack>
      <Switch
        label="Highlight on return"
        checked={repeat && !reduced}
        disabled={reduced}
        onCheckedChange={setRepeat}
      />
      <Reveal repeat={repeat}>
        <RowList label="Scoring leaders" cells={cells}>
          {leaders.map((player) => (
            <ListRow
              key={player.name}
              name={player.name}
              meta={player.club}
              badge={<strong>{player.points} points</strong>}
            />
          ))}
        </RowList>
      </Reveal>
    </Stack>
  );
}
