import { Button, Grid, Stack, TextArea, TextDiff } from "@sharpen/ui";
import { useState } from "react";

const roster = "1  Avery\n5  Noa\n12  Kai\n19  Jules";
const changed = "1  Avery\n5  Noa\n14  Morgan\n19  Jules";
export default function CompareRoster() {
  const [next, setNext] = useState(changed);
  return (
    <Grid columns={2} min="17rem">
      <Stack>
        <TextArea
          label="Jersey list"
          rows={4}
          value={next}
          onChange={(event) => setNext(event.currentTarget.value)}
        />
        <Button disabled={next === roster} onClick={() => setNext(roster)}>
          Restore roster
        </Button>
      </Stack>
      <TextDiff label="Roster changes" before={roster} after={next} />
    </Grid>
  );
}
