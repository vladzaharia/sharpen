import {
  AnimatedNumber,
  Button,
  DisplayValue,
  Inline,
  Stack,
  Switch,
  useReducedMotion,
} from "@sharpen/ui";
import { useState } from "react";

const opening = 999;
export default function SeasonSaves() {
  const [saves, setSaves] = useState(opening);
  const [quiet, setQuiet] = useState(false);
  const reduced = useReducedMotion();
  return (
    <Stack>
      <Inline justify="space-between" align="center">
        <output>
          <DisplayValue value={saves} unit="saves">
            <AnimatedNumber value={saves} reserve={1000} motion={!quiet} />
          </DisplayValue>
        </output>
        <Inline>
          <Button variant="primary" onClick={() => setSaves(saves + 1)}>
            Add save
          </Button>
          <Button
            aria-disabled={saves === opening}
            onClick={saves > opening ? () => setSaves(saves - 1) : undefined}
          >
            Undo
          </Button>
        </Inline>
      </Inline>
      <Switch
        label="Reduce count motion"
        checked={reduced || quiet}
        disabled={reduced}
        onCheckedChange={setQuiet}
      />
    </Stack>
  );
}
