import {
  Action,
  Actions,
  Button,
  Foot,
  type LateMinutes,
  LatePick,
} from "@sharpen/ui";
import { AlarmClock, Navigation, Phone } from "lucide-react";
import { useState } from "react";

export default function GameActions() {
  const [open, setOpen] = useState(false);
  const [late, setLate] = useState<LateMinutes>(0);
  return (
    <div className="stack">
      {open && <LatePick value={late} onChange={setLate} />}
      <Foot>
        <Button size="big" wide>
          I’m in
        </Button>
        <Actions>
          <Action
            sign={<AlarmClock aria-hidden />}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            Running late
          </Action>
          <Action sign={<Navigation aria-hidden />} href="#rink-directory">
            Directions
          </Action>
          <Action sign={<Phone aria-hidden />} blocked="Calling needs a signal">
            Call
          </Action>
        </Actions>
      </Foot>
    </div>
  );
}
