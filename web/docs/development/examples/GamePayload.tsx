import { Grid, JsonTree, TextArea } from "@sharpen/ui";
import { useState } from "react";

const game = `{
  "rink": "West",
  "score": [2, 0],
  "final": false,
  "overtime": null
}`;
export default function GamePayload() {
  const [text, setText] = useState(game);
  return (
    <Grid columns={2} min="17rem">
      <TextArea
        label="Game JSON"
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        dir="ltr"
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
        rows={6}
      />
      <JsonTree label="Game data" source={text} />
    </Grid>
  );
}
