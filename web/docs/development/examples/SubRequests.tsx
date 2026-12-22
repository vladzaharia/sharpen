import {
  RadioGroup,
  Reveal,
  SwitchBlock,
  SwitchBlockValue,
  SwitchHalves,
} from "@sharpen/ui";
import { Clapperboard, Clock, Hand } from "lucide-react";
import { useState } from "react";

const times = ["7:00", "8:00", "9:15", "10:30"];
const teams = [
  { id: "owls", name: "Ice Owls" },
  { id: "barn", name: "Barn Owls" },
];

export default function SubRequests() {
  const [on, setOn] = useState(true);
  const [time, setTime] = useState("8:00");
  const [open, setOpen] = useState(false);
  const [clips, setClips] = useState<string[]>(["barn"]);
  return (
    <div>
      <SwitchBlock
        name="Available to sub"
        sign={<Hand />}
        value={on}
        onChange={setOn}
        note="For captains and alternates who list you as a sub"
      >
        <SwitchBlockValue
          sign={<Clock />}
          label="Puck drop before"
          value={time}
          unit="PM"
          open={open}
          onOpen={() => setOpen(!open)}
        />
        <Reveal when={open}>
          <RadioGroup
            label="Puck drop before"
            hideLabel
            name="before"
            options={times.map((value) => ({ value, label: `${value} PM` }))}
            value={time}
            onValueChange={setTime}
          />
        </Reveal>
      </SwitchBlock>
      <SwitchHalves
        name="Clips for goalies"
        sign={<Clapperboard />}
        paint="snow"
        halves={teams.map((team) => ({
          ...team,
          value: clips.includes(team.id),
        }))}
        onChange={(id, value) =>
          setClips(value ? [...clips, id] : clips.filter((team) => team !== id))
        }
      />
    </div>
  );
}
