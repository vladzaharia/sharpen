import {
  Field,
  SwitchBlock,
  SwitchBlockValue,
  SwitchHalves,
} from "@sharpen/ui";
import { useState } from "react";

export default function SubRequests() {
  const [on, setOn] = useState(true);
  const [time, setTime] = useState("20:00");
  const [open, setOpen] = useState(false);
  const [clips, setClips] = useState({ owls: true, barn: false });
  return (
    <div>
      <SwitchBlock name="Available to sub" value={on} onChange={setOn}>
        <SwitchBlockValue
          label="Puck drop before"
          value={time}
          open={open}
          onOpen={() => setOpen(!open)}
        />
        {open && (
          <Field label="New time">
            <input
              type="time"
              value={time}
              onChange={(event) => setTime(event.target.value || time)}
            />
          </Field>
        )}
      </SwitchBlock>
      <SwitchHalves
        name="Clips for goalies"
        paint="snow"
        halves={[
          { id: "owls", name: "Ice Owls", value: clips.owls },
          { id: "barn", name: "Barn Owls", value: clips.barn },
        ]}
        onChange={(id, value) => setClips({ ...clips, [id]: value })}
      />
    </div>
  );
}
