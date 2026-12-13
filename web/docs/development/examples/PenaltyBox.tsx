import { Inline, Presence, Stack, Swap, Switch } from "@sharpen/ui";
import { useState } from "react";

export default function PenaltyBox() {
  const [penalty, setPenalty] = useState(true);
  return (
    <Stack>
      <Inline justify="space-between" align="center">
        <Switch
          label="Minor penalty"
          checked={penalty}
          onCheckedChange={setPenalty}
        />
        <strong role="status">
          <Swap active={penalty} fallback="5 on 5">
            4 on 5
          </Swap>
        </strong>
      </Inline>
      <Presence present={penalty}>
        <Inline justify="space-between">
          <span>Lee, hooking</span>
          <strong>2 minutes</strong>
        </Inline>
      </Presence>
    </Stack>
  );
}
